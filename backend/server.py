from fastapi import FastAPI, APIRouter, Depends, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
import json as json_module
import base64
import io
from pathlib import Path
from pydantic import BaseModel, EmailStr, Field
from typing import List, Optional, Dict, Any
import uuid
from datetime import datetime, timezone, timedelta
from jose import JWTError, jwt
from passlib.context import CryptContext
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from bson import ObjectId
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

# RAG pipeline services (Lease / Landlord-Tenant)
from services.legal_retriever import retrieve_statutes
from services.lease_extractor import extract_lease_clauses, format_clauses_for_prompt
from services.landlord_composer import (
    LANDLORD_SYSTEM_PROMPT_RAG,
    build_user_message as build_landlord_user_message,
    check_grounding as check_landlord_grounding,
)
from services import ask_chat as ask_service

# MongoDB
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "mykaren_db")
client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]

# JWT / Auth
JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = os.environ.get("JWT_ALGORITHM", "HS256")
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.environ.get("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))

# LLM
EMERGENT_LLM_KEY = os.environ["EMERGENT_LLM_KEY"]

# Password hashing
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

app = FastAPI(title="MyKaren API")
api_router = APIRouter(prefix="/api")

# ─── CORS ─────────────────────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── HELPERS ──────────────────────────────────────────────────────────────────
def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, JWT_SECRET, algorithm=JWT_ALGORITHM)


def serialize_doc(doc: dict) -> dict:
    """Convert ObjectId to string and remove _id."""
    if doc is None:
        return doc
    result = {}
    for k, v in doc.items():
        if k == "_id":
            result["id"] = str(v)
        elif isinstance(v, ObjectId):
            result[k] = str(v)
        else:
            result[k] = v
    return result


async def get_current_user(token: str = Depends(oauth2_scheme)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id: str = payload.get("sub")
        if user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    user = await db.users.find_one({"_id": ObjectId(user_id)})
    if user is None:
        raise credentials_exception
    return user


# ─── MODELS ───────────────────────────────────────────────────────────────────
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str
    full_name: Optional[str] = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: str
    email: str
    full_name: Optional[str]
    subscription_tier: str


class UserResponse(BaseModel):
    id: str
    email: str
    full_name: Optional[str]
    subscription_tier: str
    letter_credits: int
    personal_info: Optional[Dict[str, Any]] = None


class LetterGenerateRequest(BaseModel):
    category: str
    form_data: Dict[str, Any]
    attached_vault_doc_ids: List[str] = []


class LetterResponse(BaseModel):
    id: str
    category: str
    title: str
    letter_text: str
    created_at: str
    form_data: Dict[str, Any]
    saved_to_folder_id: Optional[str] = None
    saved_to_folder_name: Optional[str] = None
    legal_citations: List[Dict[str, Any]] = []
    document_grounded: bool = False
    jurisdiction_label: Optional[str] = None
    used_rag_pipeline: bool = False


class CustodyChatRequest(BaseModel):
    message: str
    session_id: Optional[str] = None


class CustodyChatResponse(BaseModel):
    reply: str
    session_id: str


class SubscribeRequest(BaseModel):
    plan: str  # "consumer" | "family" | "free"


# ─── LETTER PROMPTS ───────────────────────────────────────────────────────────
CATEGORY_PROMPTS = {
    "flight": """You are an expert consumer rights advocate drafting a formal complaint letter on behalf of a passenger affected by a flight disruption. 

Use the following legal frameworks as applicable:
- EU Regulation EC 261/2004: Passengers on flights departing from EU airports, or arriving at EU airports on EU-based carriers, are entitled to compensation of €250 (flights ≤1,500km), €400 (flights 1,500-3,500km), or €600 (flights >3,500km) for cancellations or delays of 3+ hours, unless caused by extraordinary circumstances.
- UK261 (UK version of EC261 post-Brexit): Same provisions apply for flights departing UK airports.
- US DOT 14 CFR Part 250: Passengers denied boarding involuntarily on US domestic/international flights are entitled to compensation of 200% of one-way fare (max $775) for delays of 1-2 hours, or 400% (max $1,550) for delays over 2 hours.

Draft a formal, firm but professional complaint letter addressed to the airline's customer relations department. The letter should:
1. State the facts clearly (flight number, date, route, type of disruption)
2. Cite the specific regulation(s) that entitle the passenger to compensation
3. State the exact compensation amount demanded
4. Set a 14-day deadline for response
5. Mention potential escalation to aviation authority (CAA, FAA, or relevant body)
6. Be signed by the passenger

Include at the top: [Passenger Name], [Date], To: Customer Relations Team
End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "landlord": """You are an expert tenant rights advocate drafting a formal complaint letter to a landlord or property management company.

Reference the following legal frameworks:
- Implied Warranty of Habitability: In all US states, landlords must maintain rental properties in a habitable condition. Failure to repair essential services (heating, plumbing, electrical, structural integrity) may constitute a breach.
- California: Civil Code §1941-1942 — Tenant right to withhold rent or repair-and-deduct for uninhabitable conditions.
- New York: Real Property Law §235-b — Warranty of habitability is non-waivable.
- Texas: Property Code §92.056 — Landlord must repair within 7 days of written notice.
- Florida: Statute §83.51 — Landlord must maintain premises in compliance with building, housing, and health codes.
- UK: Landlord and Tenant Act 1985 s.11 — Landlord must keep structure and exterior in repair, and keep installations for water, gas, electricity, sanitation, and heating in working order.

Draft a formal letter that:
1. Describes the defect/issue clearly with dates it was first reported
2. Cites the applicable state/national statute
3. Demands repair within a specified timeline (7-14 days)
4. States consequences if not remedied (rent withholding, local authority referral, legal action)
5. Requests written confirmation of the repair schedule

End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "product": """You are a consumer rights expert drafting a formal complaint letter regarding a faulty product.

Reference the following legal frameworks:
- Magnuson-Moss Warranty Act (US): Federal law governing written warranties on consumer products. Express warranties must be honored. Implied warranty of merchantability means a product must work for its intended purpose.
- UK Consumer Rights Act 2015: Goods must be of satisfactory quality, fit for purpose, and as described. Consumer has right to repair, replacement, or full refund within 30 days (short-term right to reject); repair/replacement within 6 months.
- Sale of Goods Act 1979 (UK): Goods must be of satisfactory quality and fit for purpose.
- EU Consumer Sales Directive: 2-year guarantee period on all consumer goods in EU member states.

Draft a formal letter that:
1. Describes the product defect with purchase details
2. Cites applicable consumer protection law
3. Demands either: repair, replacement, or full refund (specify which)
4. Sets a 14-day deadline
5. States next steps (small claims court, trading standards, consumer protection agency)

End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "work": """You are an employment law advocate drafting a formal grievance letter on behalf of an employee.

Reference the following legal frameworks:
- US: Title VII of the Civil Rights Act 1964 (discrimination based on race, color, religion, sex, national origin); ADA (disability discrimination); FLSA (Fair Labor Standards Act — unpaid wages, overtime); FMLA (Family and Medical Leave Act).
- UK: Equality Act 2010 (protected characteristics); Employment Rights Act 1996 (unfair dismissal after 2 years' service); National Minimum Wage Act 1998; Working Time Regulations 1998.
- EU: Equal Treatment Framework Directive 2000/78/EC.

Draft a formal grievance/complaint letter that:
1. States the nature of the employment issue clearly
2. Provides dates and details of specific incidents
3. Cites relevant employment legislation
4. Requests specific remedies (back pay, reinstatement, written apology, investigation)
5. Sets a 14-day deadline for response
6. Mentions escalation to employment tribunal / EEOC / labor board if unresolved

End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "insurance": """You are an insurance claims advocate drafting a formal appeal letter against an insurance denial.

Reference the following legal frameworks:
- US: Each state has an Insurance Commissioner overseeing bad faith insurance practices. Unfair Claims Settlement Practices Act (model legislation adopted in most US states).
- California Insurance Code §790.03: Prohibits insurers from misrepresenting policy provisions, failing to acknowledge claims promptly, not attempting good-faith settlement.
- UK: Financial Services and Markets Act 2000; FCA ICOBS rules (Insurance Conduct of Business); Financial Ombudsman Service (FOS) jurisdiction.
- ACA (US): Health insurance appeals must be available under the Affordable Care Act for internal and external review.

Draft a formal insurance appeal letter that:
1. References the specific policy number and claim details
2. Clearly states why the denial is incorrect
3. Cites specific policy language or statute that supports the claim
4. Requests reversal of the decision within 30 days
5. States next steps (State Insurance Commissioner complaint, FOS referral, litigation)
6. Requests the insurer to provide specific written justification for denial

End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "banned": """You are a consumer rights advocate drafting a formal complaint letter on behalf of a consumer who has been wrongfully banned or excluded from a service.

Reference the following legal frameworks:
- US: Section 1981 of the Civil Rights Act of 1866 (race discrimination in contracts); Title II of the Civil Rights Act 1964 (public accommodations); ADA Title III (disability); various state consumer protection statutes.
- UK: Equality Act 2010 (protected characteristics in provision of goods and services); Consumer Rights Act 2015.
- EU: Directive 2000/43/EC (racial equality); Directive 2004/113/EC (equal treatment in goods and services).
- GDPR/UK GDPR: Right to erasure, right to know basis for decisions affecting you.

Draft a formal letter that:
1. Describes the circumstances of the ban/exclusion
2. Requests clear written explanation of the reason for ban
3. Cites applicable anti-discrimination law if relevant
4. Challenges any automated/unfair decision-making process
5. Demands reinstatement or full account restoration within 14 days
6. States intent to escalate to relevant regulatory body or pursue legal action

End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "custody": """You are a family law specialist helping a parent understand their custody rights. This is a Q&A chat — respond helpfully, citing common custody law principles.

Important areas to cover:
- Child's best interests standard (universal principle)
- Parenting time / visitation rights
- Modification of custody orders
- Relocation with children
- Child support obligations
- Violation of custody orders and remedies
- Emergency custody modifications
- Grandparent visitation rights

Always be empathetic, clear, and practical. Suggest consulting a family law attorney for specific legal advice.
End responses with: "Note: MyKaren is a self-help tool, not a law firm. This is not legal advice."
""",
    "other": """You are a consumer rights expert drafting a formal complaint letter for a general dispute.

Reference applicable frameworks:
- US: FTC Act Section 5 (unfair or deceptive acts); State consumer protection statutes (UDAP laws); Small Claims Court as accessible remedy.
- UK: Consumer Rights Act 2015; Consumer Protection from Unfair Trading Regulations 2008; Alternative Dispute Resolution (ADR) schemes.
- EU: EU Consumer Protection Laws; Alternative Dispute Resolution Directive.

Draft a formal complaint letter that:
1. States the dispute clearly with all relevant facts and dates
2. Cites applicable consumer protection law
3. States specific remedy requested (refund, repair, apology, compensation)
4. Sets a 14-day deadline for resolution
5. States next steps (small claims court, ombudsman, regulatory body)

End with: "MyKaren is a self-help tool, not a law firm. This is not legal advice."
"""
}

CATEGORY_TITLES = {
    "flight": "Flight Disruption Compensation Letter",
    "landlord": "Tenant Complaint & Repair Demand Letter",
    "product": "Faulty Product Complaint Letter",
    "work": "Employment Grievance Letter",
    "insurance": "Insurance Denial Appeal Letter",
    "banned": "Service Exclusion Complaint Letter",
    "custody": "Family Law Inquiry Response",
    "other": "Consumer Complaint Letter",
}

PREMIUM_CATEGORIES = {"insurance", "banned", "custody"}


# ─── PRESET FOLDERS ───────────────────────────────────────────────────────────
PRESET_FOLDERS = [
    {"key": "lease",     "name": "Lease / Tenancy",     "icon": "home",          "color": "#0A84FF", "doc_types": ["lease_agreement"]},
    {"key": "custody",   "name": "Custody & Family",    "icon": "people",        "color": "#BF5AF2", "doc_types": ["custody_order"]},
    {"key": "insurance", "name": "Insurance",           "icon": "shield",        "color": "#32D74B", "doc_types": ["insurance_policy"]},
    {"key": "employment","name": "Employment",          "icon": "briefcase",     "color": "#9898A0", "doc_types": ["employment_contract"]},
    {"key": "receipts",  "name": "Receipts & Bills",    "icon": "receipt",       "color": "#FF9F0A", "doc_types": ["receipt"]},
    {"key": "legal",     "name": "Legal Notices",       "icon": "document-text", "color": "#FF453A", "doc_types": ["legal_notice"]},
    {"key": "other",     "name": "Other Documents",     "icon": "folder",        "color": "#5AC8FA", "doc_types": ["other"]},
]


async def ensure_preset_folders(user_id: str) -> List[dict]:
    """Create the 7 preset folders for a user if they don't exist yet.
    Also back-fills folder_id on existing vault docs that match a preset.
    Returns the full folder list (preset + custom) in display order."""
    existing = await db.vault_folders.find({"user_id": user_id, "is_preset": True}).to_list(50)
    existing_keys = {f.get("preset_key") for f in existing}
    now = datetime.now(timezone.utc).isoformat()
    created_keys: List[str] = []

    for preset in PRESET_FOLDERS:
        if preset["key"] in existing_keys:
            continue
        folder = {
            "_id": str(uuid.uuid4()),
            "user_id": user_id,
            "name": preset["name"],
            "icon": preset["icon"],
            "color": preset["color"],
            "is_preset": True,
            "preset_key": preset["key"],
            "created_at": now,
        }
        await db.vault_folders.insert_one(folder)
        created_keys.append(preset["key"])

    if created_keys:
        # Back-fill folder_id on existing docs by document_type
        for preset in PRESET_FOLDERS:
            if preset["key"] not in created_keys:
                continue
            folder = await db.vault_folders.find_one(
                {"user_id": user_id, "preset_key": preset["key"]}
            )
            if folder and preset["doc_types"]:
                await db.vault_documents.update_many(
                    {
                        "user_id": user_id,
                        "document_type": {"$in": preset["doc_types"]},
                        "$or": [{"folder_id": {"$exists": False}}, {"folder_id": None}],
                    },
                    {"$set": {"folder_id": folder["_id"]}},
                )

    folders = await db.vault_folders.find({"user_id": user_id}).to_list(200)
    # Preset folders first (by their fixed order), then custom
    preset_order = {p["key"]: i for i, p in enumerate(PRESET_FOLDERS)}
    folders.sort(key=lambda f: (
        0 if f.get("is_preset") else 1,
        preset_order.get(f.get("preset_key"), 999),
        f.get("name", "").lower(),
    ))
    return folders


# ─── AUTH ROUTES ──────────────────────────────────────────────────────────────
@api_router.post("/auth/register", response_model=TokenResponse)
async def register(req: RegisterRequest):
    existing = await db.users.find_one({"email": req.email})
    if existing:
        raise HTTPException(status_code=409, detail="Email already registered")

    hashed = hash_password(req.password)
    user_doc = {
        "_id": ObjectId(),
        "email": req.email,
        "full_name": req.full_name or "",
        "hashed_password": hashed,
        "subscription_tier": "free",
        "subscription_expires_at": None,
        "letter_credits": 1,  # 1 free letter on signup
        "has_used_free_trial": False,
        "created_at": datetime.now(timezone.utc),
    }
    await db.users.insert_one(user_doc)
    token = create_access_token({"sub": str(user_doc["_id"])})
    return TokenResponse(
        access_token=token,
        user_id=str(user_doc["_id"]),
        email=req.email,
        full_name=req.full_name or "",
        subscription_tier="free",
    )


@api_router.post("/auth/login", response_model=TokenResponse)
async def login(form_data: OAuth2PasswordRequestForm = Depends()):
    user = await db.users.find_one({"email": form_data.username})
    if not user or not verify_password(form_data.password, user["hashed_password"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = create_access_token({"sub": str(user["_id"])})
    return TokenResponse(
        access_token=token,
        user_id=str(user["_id"]),
        email=user["email"],
        full_name=user.get("full_name", ""),
        subscription_tier=user.get("subscription_tier", "free"),
    )


@api_router.post("/auth/login-json", response_model=TokenResponse)
async def login_json(req: LoginRequest):
    user = await db.users.find_one({"email": req.email})
    if not user or not verify_password(req.password, user["hashed_password"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = create_access_token({"sub": str(user["_id"])})
    return TokenResponse(
        access_token=token,
        user_id=str(user["_id"]),
        email=user["email"],
        full_name=user.get("full_name", ""),
        subscription_tier=user.get("subscription_tier", "free"),
    )


@api_router.get("/auth/me", response_model=UserResponse)
async def get_me(current_user=Depends(get_current_user)):
    return UserResponse(
        id=str(current_user["_id"]),
        email=current_user["email"],
        full_name=current_user.get("full_name", ""),
        subscription_tier=current_user.get("subscription_tier", "free"),
        letter_credits=current_user.get("letter_credits", 0),
        personal_info=current_user.get("personal_info") or {},
    )


# ─── LETTER ROUTES ────────────────────────────────────────────────────────────
@api_router.post("/letters/generate", response_model=LetterResponse)
async def generate_letter(req: LetterGenerateRequest, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    subscription_tier = current_user.get("subscription_tier", "free")
    letter_credits = current_user.get("letter_credits", 0)

    # Check access
    if req.category in PREMIUM_CATEGORIES and subscription_tier == "free" and letter_credits <= 0:
        raise HTTPException(
            status_code=402,
            detail="Premium subscription required for this category",
        )
    if req.category not in PREMIUM_CATEGORIES and subscription_tier == "free":
        if current_user.get("has_used_free_trial") and letter_credits <= 0:
            raise HTTPException(
                status_code=402,
                detail="Letter credit required. Please upgrade your plan.",
            )

    # ── RAG outputs (filled by either the new pipeline OR left empty for legacy) ──
    legal_citations: List[Dict[str, Any]] = []
    document_grounded: bool = False
    jurisdiction_label_out: Optional[str] = None
    used_rag_pipeline: bool = False
    letter_text: str = ""

    personal_info = current_user.get("personal_info", {})
    user_state = (personal_info.get("state") or "").strip()
    user_country_raw = (personal_info.get("country") or "").strip()
    user_country = user_country_raw.lower()
    is_us = user_country in {"united states", "usa", "us", "u.s.", "u.s.a.", "u.s.a", "america"}
    is_uk = user_country in {"united kingdom", "uk", "u.k.", "england", "scotland", "wales", "northern ireland", "great britain", "britain"}
    is_ireland = user_country in {"ireland", "republic of ireland", "ie"}
    is_canada = user_country in {"canada", "ca"}
    is_australia = user_country in {"australia", "au"}
    is_eu = user_country in {
        "germany", "france", "spain", "italy", "netherlands", "belgium", "portugal",
        "sweden", "denmark", "finland", "austria", "poland", "czech republic", "greece",
    }

    # ─── RAG pipeline branch — currently: landlord only ───────────────────────
    if req.category == "landlord":
        used_rag_pipeline = True
        full_name = (
            personal_info.get("full_name") or current_user.get("full_name")
            or req.form_data.get("tenant_name") or ""
        )
        sender_parts = list(filter(None, [
            full_name,
            personal_info.get("address_line_1", ""),
            personal_info.get("address_line_2", ""),
            ", ".join(filter(None, [
                personal_info.get("city", ""),
                personal_info.get("state", ""),
                personal_info.get("postcode", ""),
            ])),
            personal_info.get("country", ""),
            f"Tel: {personal_info['phone']}" if personal_info.get("phone") else "",
            f"Email: {current_user['email']}",
        ]))
        sender_block = (
            "SENDER DETAILS (use in letter header):\n" + "\n".join(sender_parts)
        ) if sender_parts else ""

        complaint_text = " ".join([
            str(v) for v in req.form_data.values()
            if v and isinstance(v, str)
        ])
        user_complaint = (
            req.form_data.get("issue_description")
            or req.form_data.get("complaint")
            or req.form_data.get("description")
            or complaint_text
        )

        # Stage A — retrieve curated state law
        retrieval = retrieve_statutes(
            category="landlord",
            country=user_country_raw,
            state=user_state,
            complaint_text=complaint_text,
            top_k=8,
        )
        legal_citations = retrieval["items"]
        jurisdiction_label_out = retrieval["jurisdiction_label"]

        # Stage B — extract lease clauses (if user attached a vault doc)
        lease_clauses_block = ""
        has_lease = False
        if req.attached_vault_doc_ids:
            # Prefer a doc explicitly typed as lease/tenancy; else first attached
            preferred = await db.vault_documents.find_one({
                "_id": {"$in": req.attached_vault_doc_ids},
                "user_id": user_id,
                "document_type": {"$in": ["lease_agreement", "tenancy_agreement", "rental_agreement"]},
            })
            if not preferred:
                preferred = await db.vault_documents.find_one({
                    "_id": {"$in": req.attached_vault_doc_ids},
                    "user_id": user_id,
                })
            if preferred and preferred.get("extracted_text"):
                cached = preferred.get("lease_extraction") or {}
                extraction = await extract_lease_clauses(
                    preferred["extracted_text"],
                    cached_extraction=cached,
                )
                if not extraction.get("cached") and extraction.get("clauses"):
                    await db.vault_documents.update_one(
                        {"_id": preferred["_id"]},
                        {"$set": {"lease_extraction": {
                            "clauses": extraction["clauses"],
                            "source_hash": extraction["source_hash"],
                            "model": extraction.get("model", ""),
                        }}},
                    )
                if extraction.get("clauses"):
                    has_lease = True
                    lease_clauses_block = format_clauses_for_prompt(extraction["clauses"])

        # Stage C — compose letter
        extra_instructions = (
            req.form_data.get("extra_instructions")
            or req.form_data.get("_extra_instructions")
            or ""
        )
        user_message_text = build_landlord_user_message(
            sender_block=sender_block,
            user_complaint=user_complaint,
            statutes=legal_citations,
            jurisdiction_label=retrieval["jurisdiction_label"],
            is_default_fallback=retrieval["is_default_fallback"],
            lease_clauses_block=lease_clauses_block,
            has_lease=has_lease,
            property_address=str(req.form_data.get("property_address", "") or ""),
            landlord_name=str(req.form_data.get("landlord_name", "") or ""),
            tenant_name=str(req.form_data.get("tenant_name", "") or full_name or ""),
            extra_instructions=extra_instructions,
        )

        try:
            session_id = f"letter-rag-{user_id}-{uuid.uuid4()}"
            chat = LlmChat(
                api_key=EMERGENT_LLM_KEY,
                session_id=session_id,
                system_message=LANDLORD_SYSTEM_PROMPT_RAG,
            ).with_model("openai", "gpt-4o-mini")
            response = await chat.send_message(UserMessage(text=user_message_text))
            letter_text = response or ""
        except Exception as e:
            logger.error(f"RAG LLM error: {e}")
            raise HTTPException(status_code=500, detail="Failed to generate letter. Please try again.")

        grounding = check_landlord_grounding(letter_text, legal_citations)
        document_grounded = bool(grounding["document_grounded"])

    # ─── LEGACY pipeline (all other categories) ───────────────────────────────
    if not used_rag_pipeline:
        system_prompt = CATEGORY_PROMPTS.get(req.category, CATEGORY_PROMPTS["other"])
        state_aware_categories = {"landlord", "custody", "insurance", "work", "banned"}

        state_directive = ""
        if req.category in state_aware_categories:
            if is_us and user_state:
                state_directive = (
                    f"\n\nJURISDICTION DIRECTIVE: The sender is a resident of {user_state}, "
                    f"United States. You MUST cite specific {user_state} state statutes, codes, "
                    f"or case law that govern this matter wherever applicable. Where federal law "
                    f"applies, cite that too. Do NOT cite laws from other states unless directly "
                    f"relevant. Use {user_state}'s actual statutory section numbers (e.g. for "
                    f"California landlord-tenant: Civil Code §§1941-1942; for New York: RPL §235-b; "
                    f"for Texas: Property Code §92.056) — pick what's correct for {user_state}."
                )
            elif is_us and not user_state:
                state_directive = (
                    "\n\nJURISDICTION DIRECTIVE: The sender is in the United States but has NOT "
                    "yet provided their state. You MUST include a clearly-worded prefatory note at "
                    "the very top of the letter (italicised or bracketed) stating: '[NOTE TO USER: "
                    "Without your state, MyKaren cannot validate or reference specific state "
                    "statutes, laws, or active case law. Add your state in Personal Details "
                    "(Settings → Personal Details) and regenerate this letter for state-specific "
                    "citations.]' Then proceed with FEDERAL law citations only and generic "
                    "principles — do NOT fabricate or guess state statutes."
                )
            elif is_uk:
                state_directive = (
                    "\n\nJURISDICTION DIRECTIVE: The sender is a UK resident. You MUST cite UK "
                    "law and statutes ONLY — do NOT cite any US state statutes. Use the "
                    "appropriate UK Acts for the category (e.g. landlord: Landlord and Tenant Act "
                    "1985 s.11, Homes (Fitness for Human Habitation) Act 2018; employment: "
                    "Equality Act 2010, Employment Rights Act 1996; consumer: Consumer Rights "
                    "Act 2015; insurance: FCA ICOBS rules, Financial Ombudsman Service). Refer "
                    "to the relevant UK regulator or ombudsman for escalation. Where applicable "
                    "in Scotland or Northern Ireland, mention the equivalent local statute."
                )
            elif is_ireland:
                state_directive = (
                    "\n\nJURISDICTION DIRECTIVE: The sender is in the Republic of Ireland. Cite "
                    "Irish statutes ONLY — do NOT cite US or UK law. Use Residential Tenancies "
                    "Act 2004 (landlord), Employment Equality Acts 1998-2015 (work), Consumer "
                    "Protection Act 2007, etc. Reference the Workplace Relations Commission, "
                    "RTB, or Financial Services and Pensions Ombudsman as applicable."
                )
            elif is_canada:
                state_directive = (
                    "\n\nJURISDICTION DIRECTIVE: The sender is in Canada. Cite Canadian federal "
                    "and provincial law ONLY — do NOT cite US state statutes. If a Canadian "
                    "province is provided, cite that province's laws (e.g. Ontario Residential "
                    "Tenancies Act 2006). Otherwise, cite federal law and recommend the user "
                    "add their province for province-specific citations."
                )
            elif is_australia:
                state_directive = (
                    "\n\nJURISDICTION DIRECTIVE: The sender is in Australia. Cite Australian "
                    "Commonwealth and state law ONLY — do NOT cite US state statutes. Reference "
                    "the relevant state's Residential Tenancies Act, Fair Work Act 2009, "
                    "Australian Consumer Law (ACL), etc."
                )
            elif is_eu:
                state_directive = (
                    "\n\nJURISDICTION DIRECTIVE: The sender is in an EU member state. Cite EU "
                    "directives and the relevant national implementations ONLY — do NOT cite US "
                    "state statutes. Use Consumer Sales Directive, GDPR, Working Time Directive, "
                    "Equal Treatment Framework Directive, and the equivalent national civil/"
                    "employment codes."
                )
            elif user_country:
                # Other countries — explicit non-US directive
                country_display = personal_info.get("country", user_country.title())
                state_directive = (
                    f"\n\nJURISDICTION DIRECTIVE: The sender is in {country_display}. Do NOT "
                    f"cite US state statutes. Cite the relevant {country_display} national "
                    f"laws, regulations, and ombudsman processes only. If you are uncertain "
                    f"about specific {country_display} statutes, state generic legal principles "
                    f"and recommend the user consult a local solicitor."
                )

        # Build user message from form data
        form_lines = []
        for key, value in req.form_data.items():
            if value:
                label = key.replace("_", " ").title()
                form_lines.append(f"{label}: {value}")
        form_text = "\n".join(form_lines)

        user_message_text = f"""Please draft a complete, formal complaint letter using the following details:

{form_text}

The letter should be professional, firm, and cite the relevant laws. Include all standard letter formatting (sender details placeholder, date, recipient address placeholder, subject line, body paragraphs, closing signature placeholder). Make it comprehensive and ready to send.{state_directive}"""

        # Inject user's personal info as sender details
        full_name = personal_info.get("full_name") or current_user.get("full_name") or req.form_data.get("your_name") or req.form_data.get("tenant_name") or req.form_data.get("passenger_names") or ""
        if personal_info or full_name:
            sender_parts = list(filter(None, [
                full_name,
                personal_info.get("address_line_1", ""),
                personal_info.get("address_line_2", ""),
                ", ".join(filter(None, [
                    personal_info.get("city", ""),
                    personal_info.get("state", ""),
                    personal_info.get("postcode", ""),
                ])),
                personal_info.get("country", ""),
                f"Tel: {personal_info['phone']}" if personal_info.get("phone") else "",
                f"Email: {current_user['email']}",
            ]))
            if sender_parts:
                user_message_text = f"SENDER DETAILS (use in letter header):\n" + "\n".join(sender_parts) + "\n\n" + user_message_text

        # If scanned document context provided, enrich the prompt
        doc_context = req.form_data.get('document_context', '').strip()
        if doc_context:
            user_message_text += f"""

IMPORTANT — DOCUMENT CONTEXT: The user has scanned a relevant legal document. Reference specific clauses, dates, and provisions from it in the letter:

{doc_context[:3500]}

Cite specific clauses from the above document (by number/heading if visible) to make the letter more legally compelling."""

        try:
            session_id = f"letter-{user_id}-{uuid.uuid4()}"
            chat = LlmChat(
                api_key=EMERGENT_LLM_KEY,
                session_id=session_id,
                system_message=system_prompt,
            ).with_model("openai", "gpt-4o-mini")

            response = await chat.send_message(UserMessage(text=user_message_text))
            letter_text = response

        except Exception as e:
            logger.error(f"LLM error: {e}")
            raise HTTPException(status_code=500, detail="Failed to generate letter. Please try again.")

    # Decrement credit or mark trial used
    if req.category not in PREMIUM_CATEGORIES and subscription_tier == "free":
        await db.users.update_one(
            {"_id": ObjectId(user_id)},
            {"$set": {"has_used_free_trial": True}},
        )
    if letter_credits > 0 and subscription_tier == "free":
        await db.users.update_one(
            {"_id": ObjectId(user_id)},
            {"$inc": {"letter_credits": -1}},
        )

    # Save letter
    letter_id = str(uuid.uuid4())
    now_iso = datetime.now(timezone.utc).isoformat()
    letter_doc = {
        "_id": letter_id,
        "user_id": user_id,
        "category": req.category,
        "title": CATEGORY_TITLES.get(req.category, "Complaint Letter"),
        "letter_text": letter_text,
        "form_data": req.form_data,
        "created_at": now_iso,
        "legal_citations": legal_citations,
        "document_grounded": document_grounded,
        "jurisdiction_label": jurisdiction_label_out,
        "used_rag_pipeline": used_rag_pipeline,
    }
    await db.letters.insert_one(letter_doc)

    # Auto-save letter to vault folder when user attached vault docs that share a folder.
    saved_to_folder_id: Optional[str] = None
    saved_to_folder_name: Optional[str] = None
    if req.attached_vault_doc_ids:
        attached_docs = await db.vault_documents.find({
            "_id": {"$in": req.attached_vault_doc_ids},
            "user_id": user_id,
        }).to_list(50)
        folder_ids = {d.get("folder_id") for d in attached_docs if d.get("folder_id")}
        target_folder_id: Optional[str] = None
        if len(folder_ids) == 1:
            target_folder_id = next(iter(folder_ids))
        else:
            # Fall back to the preset folder matching this letter category, if it exists
            CATEGORY_TO_PRESET = {
                "landlord": "lease",
                "custody": "custody",
                "insurance": "insurance",
                "work": "employment",
                "banned": "legal",
                "flight": "receipts",
                "product": "receipts",
                "other": "other",
            }
            preset_key = CATEGORY_TO_PRESET.get(req.category)
            if preset_key:
                preset_folder = await db.vault_folders.find_one({
                    "user_id": user_id, "preset_key": preset_key
                })
                if preset_folder:
                    target_folder_id = str(preset_folder["_id"])

        if target_folder_id:
            folder_doc = await db.vault_folders.find_one({"_id": target_folder_id, "user_id": user_id})
            if folder_doc:
                saved_to_folder_id = target_folder_id
                saved_to_folder_name = folder_doc.get("name")
                # Persist on the letter so history shows folder badge
                await db.letters.update_one(
                    {"_id": letter_id},
                    {"$set": {
                        "saved_to_folder_id": saved_to_folder_id,
                        "saved_to_folder_name": saved_to_folder_name,
                    }},
                )
                # Save a vault entry pointing to this letter
                vault_letter_id = str(uuid.uuid4())
                doc_type_for_letter = {
                    "landlord": "legal_notice", "custody": "custody_order",
                    "insurance": "legal_notice", "work": "legal_notice",
                    "banned": "legal_notice", "flight": "legal_notice",
                    "product": "legal_notice", "other": "legal_notice",
                }.get(req.category, "legal_notice")
                first_para = (letter_text.split("\n\n")[0] if letter_text else "")[:280]
                await db.vault_documents.insert_one({
                    "_id": vault_letter_id,
                    "user_id": user_id,
                    "name": f"Letter — {CATEGORY_TITLES.get(req.category, 'Complaint')}",
                    "document_type": doc_type_for_letter,
                    "original_filename": "",
                    "file_type": "letter",
                    "summary": first_para,
                    "extracted_text": letter_text[:15000],
                    "key_clauses": [],
                    "parties": [],
                    "important_dates": [now_iso[:10]],
                    "financial_figures": [],
                    "created_at": now_iso,
                    "folder_id": target_folder_id,
                    "letter_id": letter_id,
                })

    return LetterResponse(
        id=letter_id,
        category=req.category,
        title=CATEGORY_TITLES.get(req.category, "Complaint Letter"),
        letter_text=letter_text,
        created_at=letter_doc["created_at"],
        form_data=req.form_data,
        saved_to_folder_id=saved_to_folder_id,
        saved_to_folder_name=saved_to_folder_name,
        legal_citations=legal_citations,
        document_grounded=document_grounded,
        jurisdiction_label=jurisdiction_label_out,
        used_rag_pipeline=used_rag_pipeline,
    )


@api_router.get("/letters/history", response_model=List[LetterResponse])
async def get_history(current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    letters = await db.letters.find({"user_id": user_id}).sort("created_at", -1).to_list(100)
    result = []
    for l in letters:
        result.append(LetterResponse(
            id=str(l["_id"]),
            category=l["category"],
            title=l.get("title", "Complaint Letter"),
            letter_text=l["letter_text"],
            created_at=l["created_at"],
            form_data=l.get("form_data", {}),
            saved_to_folder_id=l.get("saved_to_folder_id"),
            saved_to_folder_name=l.get("saved_to_folder_name"),
            legal_citations=l.get("legal_citations", []),
            document_grounded=bool(l.get("document_grounded", False)),
            jurisdiction_label=l.get("jurisdiction_label"),
            used_rag_pipeline=bool(l.get("used_rag_pipeline", False)),
        ))
    return result


@api_router.get("/letters/{letter_id}", response_model=LetterResponse)
async def get_letter(letter_id: str, current_user=Depends(get_current_user)):
    letter = await db.letters.find_one({"_id": letter_id, "user_id": str(current_user["_id"])})
    if not letter:
        raise HTTPException(status_code=404, detail="Letter not found")
    return LetterResponse(
        id=str(letter["_id"]),
        category=letter["category"],
        title=letter.get("title", "Complaint Letter"),
        letter_text=letter["letter_text"],
        created_at=letter["created_at"],
        form_data=letter.get("form_data", {}),
        saved_to_folder_id=letter.get("saved_to_folder_id"),
        saved_to_folder_name=letter.get("saved_to_folder_name"),
        legal_citations=letter.get("legal_citations", []),
        document_grounded=bool(letter.get("document_grounded", False)),
        jurisdiction_label=letter.get("jurisdiction_label"),
        used_rag_pipeline=bool(letter.get("used_rag_pipeline", False)),
    )


@api_router.patch("/letters/{letter_id}")
async def update_letter(letter_id: str, body: Dict[str, Any], current_user=Depends(get_current_user)):
    """Update a letter's text in-place (manual edit)."""
    user_id = str(current_user["_id"])
    new_text = (body.get("letter_text") or "").strip()
    if not new_text:
        raise HTTPException(status_code=400, detail="letter_text is required")
    result = await db.letters.update_one(
        {"_id": letter_id, "user_id": user_id},
        {"$set": {"letter_text": new_text, "updated_at": datetime.now(timezone.utc).isoformat()}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Letter not found")
    # Also keep the vault entry in sync if this letter was saved to a folder
    await db.vault_documents.update_many(
        {"letter_id": letter_id, "user_id": user_id},
        {"$set": {"extracted_text": new_text[:15000]}},
    )
    return {"success": True}


@api_router.post("/letters/{letter_id}/regenerate", response_model=LetterResponse)
async def regenerate_letter(letter_id: str, body: Dict[str, Any], current_user=Depends(get_current_user)):
    """Regenerate the same letter using updated form_data + extra_instructions.
    Costs 1 credit unless user has a paid subscription."""
    user_id = str(current_user["_id"])
    letter = await db.letters.find_one({"_id": letter_id, "user_id": user_id})
    if not letter:
        raise HTTPException(status_code=404, detail="Letter not found")

    subscription_tier = current_user.get("subscription_tier", "free")
    letter_credits = current_user.get("letter_credits", 0)
    if subscription_tier == "free" and letter_credits <= 0:
        raise HTTPException(status_code=402, detail="No letter credits remaining")

    # Merge old form_data with any tweaks
    new_form_data = {**letter.get("form_data", {}), **(body.get("form_data") or {})}
    extra_instructions = (body.get("extra_instructions") or "").strip()

    # Reuse generate_letter logic
    fake_req = LetterGenerateRequest(
        category=letter["category"],
        form_data={
            **new_form_data,
            **({"_extra_instructions": extra_instructions} if extra_instructions else {}),
        },
        attached_vault_doc_ids=body.get("attached_vault_doc_ids") or [],
    )
    return await generate_letter(fake_req, current_user)


# ─── ACCOUNT DELETION (GDPR) ──────────────────────────────────────────────────
@api_router.delete("/users/me")
async def delete_my_account(current_user=Depends(get_current_user)):
    """Permanently delete the user and ALL of their data (GDPR right to erasure)."""
    user_id = str(current_user["_id"])
    deletions = {
        "letters": (await db.letters.delete_many({"user_id": user_id})).deleted_count,
        "vault_documents": (await db.vault_documents.delete_many({"user_id": user_id})).deleted_count,
        "vault_folders": (await db.vault_folders.delete_many({"user_id": user_id})).deleted_count,
        "custody_sessions": (await db.custody_sessions.delete_many({"user_id": user_id})).deleted_count,
        "custody_messages": (await db.custody_messages.delete_many({"user_id": user_id})).deleted_count,
    }
    await db.users.delete_one({"_id": current_user["_id"]})
    logger.info(f"Deleted user {user_id} and data: {deletions}")
    return {"success": True, "deleted": deletions}


# ─── CUSTODY CHAT ─────────────────────────────────────────────────────────────
@api_router.post("/custody/chat", response_model=CustodyChatResponse)
async def custody_chat(req: CustodyChatRequest, current_user=Depends(get_current_user)):
    subscription_tier = current_user.get("subscription_tier", "free")
    if subscription_tier not in ("family", "consumer"):
        raise HTTPException(status_code=402, detail="Family Plan required for Custody Copilot")

    user_id = str(current_user["_id"])
    is_new_session = not req.session_id
    session_id = req.session_id or f"custody-{user_id}-{uuid.uuid4()}"
    now_iso = datetime.now(timezone.utc).isoformat()

    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=session_id,
            system_message=CATEGORY_PROMPTS["custody"],
        ).with_model("openai", "gpt-4o-mini")

        response = await chat.send_message(UserMessage(text=req.message))

        # Persist user msg + assistant reply
        title = (req.message[:60] + "…") if len(req.message) > 60 else req.message
        if is_new_session:
            await db.custody_sessions.insert_one({
                "_id": session_id,
                "user_id": user_id,
                "title": title,
                "created_at": now_iso,
                "updated_at": now_iso,
                "message_count": 2,
            })
        else:
            await db.custody_sessions.update_one(
                {"_id": session_id, "user_id": user_id},
                {"$set": {"updated_at": now_iso}, "$inc": {"message_count": 2}},
            )

        await db.custody_messages.insert_many([
            {"_id": str(uuid.uuid4()), "session_id": session_id, "user_id": user_id,
             "role": "user", "content": req.message, "created_at": now_iso},
            {"_id": str(uuid.uuid4()), "session_id": session_id, "user_id": user_id,
             "role": "assistant", "content": response, "created_at": now_iso},
        ])

        return CustodyChatResponse(reply=response, session_id=session_id)

    except Exception as e:
        logger.error(f"Custody chat error: {e}")
        raise HTTPException(status_code=500, detail="Chat service unavailable. Please try again.")


@api_router.get("/custody/sessions")
async def list_custody_sessions(current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    sessions = await db.custody_sessions.find({"user_id": user_id}).sort("updated_at", -1).to_list(100)
    return [
        {
            "id": s["_id"],
            "title": s.get("title", "Untitled"),
            "created_at": s.get("created_at", ""),
            "updated_at": s.get("updated_at", ""),
            "message_count": s.get("message_count", 0),
        }
        for s in sessions
    ]


@api_router.get("/custody/sessions/{session_id}/messages")
async def get_custody_session_messages(session_id: str, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    session = await db.custody_sessions.find_one({"_id": session_id, "user_id": user_id})
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    messages = await db.custody_messages.find(
        {"session_id": session_id, "user_id": user_id}
    ).sort("created_at", 1).to_list(500)
    return [
        {"id": m["_id"], "role": m["role"], "content": m["content"], "created_at": m["created_at"]}
        for m in messages
    ]


@api_router.delete("/custody/sessions/{session_id}")
async def delete_custody_session(session_id: str, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    result = await db.custody_sessions.delete_one({"_id": session_id, "user_id": user_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Session not found")
    await db.custody_messages.delete_many({"session_id": session_id, "user_id": user_id})
    return {"success": True}


# ─── SUBSCRIPTION (MOCK) ──────────────────────────────────────────────────────
@api_router.post("/subscription/update")
async def update_subscription(req: SubscribeRequest, current_user=Depends(get_current_user)):
    valid_plans = {"free", "consumer", "family"}
    if req.plan not in valid_plans:
        raise HTTPException(status_code=400, detail="Invalid plan")

    expires_at = None
    credits = current_user.get("letter_credits", 0)
    if req.plan in ("consumer", "family"):
        expires_at = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()

    await db.users.update_one(
        {"_id": current_user["_id"]},
        {
            "$set": {
                "subscription_tier": req.plan,
                "subscription_expires_at": expires_at,
                "letter_credits": credits,
            }
        },
    )
    return {"success": True, "subscription_tier": req.plan}


@api_router.post("/credits/add")
async def add_credits(current_user=Depends(get_current_user)):
    """Mock add 5 letter credits (simulates in-app purchase)."""
    await db.users.update_one(
        {"_id": current_user["_id"]},
        {"$inc": {"letter_credits": 5}},
    )
    updated = await db.users.find_one({"_id": current_user["_id"]})
    return {"success": True, "letter_credits": updated.get("letter_credits", 5)}


# ─── BILLING (RevenueCat + Stripe) ───────────────────────────────────────────
class RevenueCatSyncRequest(BaseModel):
    rc_user_id: str
    active_entitlements: List[str] = []
    plan: str  # "consumer" | "family" | "free"


@api_router.post("/billing/revenuecat/sync")
async def sync_revenuecat(req: RevenueCatSyncRequest, current_user=Depends(get_current_user)):
    """Called by the mobile app after a successful RevenueCat purchase / on app launch.
    Syncs the active entitlements into the user's MongoDB record."""
    valid_plans = {"free", "consumer", "family"}
    plan = req.plan if req.plan in valid_plans else "free"

    # Derive plan from entitlement names if explicit plan is wrong/missing
    ent = [e.lower() for e in (req.active_entitlements or [])]
    if "family" in ent or any("family" in e for e in ent):
        plan = "family"
    elif any("consumer" in e or "premium" in e or "pro" in e for e in ent):
        plan = "consumer"
    elif not ent:
        plan = "free"

    expires_at = None
    if plan != "free":
        expires_at = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()

    await db.users.update_one(
        {"_id": current_user["_id"]},
        {"$set": {
            "subscription_tier": plan,
            "subscription_expires_at": expires_at,
            "rc_user_id": req.rc_user_id,
            "rc_active_entitlements": req.active_entitlements,
            "billing_provider": "revenuecat",
        }},
    )
    logger.info(f"RC sync: user={current_user['_id']} plan={plan} ents={req.active_entitlements}")
    return {"success": True, "subscription_tier": plan}


@api_router.post("/billing/revenuecat/webhook")
async def revenuecat_webhook(payload: Dict[str, Any]):
    """RevenueCat → backend webhook. Currently logs only; use for renewals/cancellations.
    Configure in RC dashboard: Project Settings → Integrations → Webhook → POST /api/billing/revenuecat/webhook."""
    event_type = (payload.get("event") or {}).get("type", "unknown")
    rc_user_id = (payload.get("event") or {}).get("app_user_id")
    logger.info(f"RC webhook: type={event_type} user={rc_user_id}")
    # On CANCELLATION / EXPIRATION we should downgrade. On INITIAL_PURCHASE / RENEWAL → upgrade.
    if not rc_user_id:
        return {"received": True, "event_type": event_type}
    user = await db.users.find_one({"rc_user_id": rc_user_id})
    if not user:
        return {"received": True, "event_type": event_type}
    if event_type in ("CANCELLATION", "EXPIRATION"):
        await db.users.update_one({"_id": user["_id"]}, {"$set": {"subscription_tier": "free"}})
    elif event_type in ("INITIAL_PURCHASE", "RENEWAL", "PRODUCT_CHANGE"):
        # Plan determined by product identifier in payload
        product_id = (payload.get("event") or {}).get("product_id", "").lower()
        plan = "family" if "family" in product_id else "consumer"
        expires_at = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
        await db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"subscription_tier": plan, "subscription_expires_at": expires_at}},
        )
    return {"received": True, "event_type": event_type}


class StripeCheckoutRequest(BaseModel):
    plan: str
    currency: Optional[str] = "usd"


@api_router.post("/billing/stripe/checkout-session")
async def stripe_checkout_session(req: StripeCheckoutRequest, current_user=Depends(get_current_user)):
    """DUMMY Stripe checkout endpoint. Returns mode='dummy' so the frontend falls back
    to the mock subscription path. When the real Stripe key is configured (env STRIPE_SECRET_KEY),
    swap in a real `stripe.checkout.Session.create(...)` call."""
    stripe_key = os.environ.get("STRIPE_SECRET_KEY")
    if not stripe_key:
        # Dummy path — frontend will call /api/subscription/update
        return {
            "url": "dummy",
            "session_id": f"dummy_{uuid.uuid4()}",
            "mode": "dummy",
        }
    # Live Stripe path (placeholder — implement when STRIPE_SECRET_KEY is set)
    raise HTTPException(status_code=501, detail="Live Stripe checkout not yet wired")


@api_router.post("/billing/stripe/webhook")
async def stripe_webhook(payload: Dict[str, Any]):
    """DUMMY Stripe webhook. When real Stripe is configured, verify signature and handle
    `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`."""
    event_type = payload.get("type", "unknown")
    logger.info(f"Stripe webhook: type={event_type}")
    return {"received": True}


# ─── FILE TEXT EXTRACTION HELPERS ────────────────────────────────────────────
def extract_text_from_pdf(data: bytes) -> str:
    """Extract text from PDF. Returns empty string if the PDF is scanned/image-based."""
    try:
        import PyPDF2
        reader = PyPDF2.PdfReader(io.BytesIO(data))
        pages = []
        for i, page in enumerate(reader.pages):
            if i >= 50:  # Max 50 pages
                break
            t = page.extract_text()
            if t and t.strip():
                pages.append(t)
        text = "\n\n".join(pages)[:15000]
        # Check if we got meaningful text (not just whitespace or minimal content)
        if len(text.strip()) < 50:
            logger.info("PDF appears to be scanned/image-based (minimal text extracted)")
            return ""
        return text
    except Exception as e:
        logger.warning(f"PDF extraction error: {e}")
        return ""


async def extract_text_from_pdf_with_vision(data: bytes, user_id: str) -> str:
    """Use GPT-4o Vision to OCR a scanned PDF (first few pages)."""
    try:
        import fitz  # PyMuPDF for PDF to image conversion
    except ImportError:
        logger.warning("PyMuPDF not installed, cannot OCR scanned PDF")
        return ""
    
    try:
        doc = fitz.open(stream=data, filetype="pdf")
        all_text = []
        max_pages = min(5, len(doc))  # OCR first 5 pages max
        
        for page_num in range(max_pages):
            page = doc[page_num]
            # Render page to image (150 DPI for balance of quality and size)
            pix = page.get_pixmap(dpi=150)
            img_bytes = pix.tobytes("png")
            img_b64 = base64.b64encode(img_bytes).decode("utf-8")
            
            # Use GPT-4o to extract text from the page image
            session_id = f"pdf-ocr-{user_id}-{uuid.uuid4()}"
            chat = LlmChat(
                api_key=EMERGENT_LLM_KEY,
                session_id=session_id,
                system_message="You are a document OCR assistant. Extract ALL text from this document page exactly as it appears. Preserve formatting, headers, and structure. Return only the extracted text, nothing else.",
            ).with_model("openai", "gpt-4o")
            
            response = await chat.send_message(
                UserMessage(
                    text="Extract all text from this document page:",
                    file_contents=[ImageContent(image_base64=img_b64)],
                )
            )
            if response and response.strip():
                all_text.append(f"[Page {page_num + 1}]\n{response.strip()}")
        
        doc.close()
        return "\n\n".join(all_text)[:15000]
    except Exception as e:
        logger.warning(f"PDF Vision OCR error: {e}")
        return ""


def extract_text_from_docx(data: bytes) -> str:
    try:
        from docx import Document
        doc = Document(io.BytesIO(data))
        paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
        # Also extract table data
        for table in doc.tables:
            for row in table.rows:
                row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                if row_text:
                    paragraphs.append(row_text)
        return "\n".join(paragraphs)[:15000]
    except Exception as e:
        logger.warning(f"DOCX extraction error: {e}")
        return ""


def extract_text_from_xlsx(data: bytes) -> str:
    try:
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        lines = []
        for sheet_name in wb.sheetnames[:5]:  # Max 5 sheets
            ws = wb[sheet_name]
            lines.append(f"=== Sheet: {sheet_name} ===")
            for row in ws.iter_rows(values_only=True):
                row_text = " | ".join(str(v) for v in row if v is not None)
                if row_text.strip():
                    lines.append(row_text)
        return "\n".join(lines)[:10000]
    except Exception as e:
        logger.warning(f"XLSX extraction error: {e}")
        return ""


async def analyze_text_with_llm(text: str, document_type: str, user_id: str) -> dict:
    """Send extracted text to GPT-4o-mini for structured analysis."""
    session_id = f"analyze-{user_id}-{uuid.uuid4()}"
    chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=session_id,
        system_message=DOCUMENT_EXTRACT_PROMPT,
    ).with_model("openai", "gpt-4o-mini")

    response = await chat.send_message(
        UserMessage(
            text=f"Analyse this document text and return the JSON. Document hint: {document_type}\n\n{text[:10000]}",
        )
    )
    clean = response.strip()
    if clean.startswith("```"):
        clean = clean.split("```")[1]
        if clean.startswith("json"):
            clean = clean[4:]
        clean = clean.strip()
    return json_module.loads(clean)


# ─── VAULT MODELS ─────────────────────────────────────────────────────────────
class VaultSaveRequest(BaseModel):
    name: str
    document_type: str
    original_filename: Optional[str] = ""
    file_type: str = "image"  # image | pdf | docx | xlsx | letter
    summary: str = ""
    extracted_text: str = ""
    key_clauses: List[str] = []
    parties: List[str] = []
    important_dates: List[str] = []
    financial_figures: List[str] = []
    folder_id: Optional[str] = None


class VaultAnalyzeRequest(BaseModel):
    file_base64: str
    file_type: str  # image | pdf | docx | xlsx
    original_filename: Optional[str] = ""
    document_type: Optional[str] = "other"


class VaultDocumentResponse(BaseModel):
    id: str
    name: str
    document_type: str
    original_filename: str
    file_type: str
    summary: str
    extracted_text: str
    key_clauses: List[str]
    parties: List[str]
    important_dates: List[str]
    financial_figures: List[str]
    created_at: str
    folder_id: Optional[str] = None
    letter_id: Optional[str] = None


class VaultRenameRequest(BaseModel):
    name: str


class VaultMoveRequest(BaseModel):
    folder_id: Optional[str] = None  # None = unfile


class FolderCreateRequest(BaseModel):
    name: str
    icon: Optional[str] = "folder"
    color: Optional[str] = "#5AC8FA"


class FolderUpdateRequest(BaseModel):
    name: Optional[str] = None
    icon: Optional[str] = None
    color: Optional[str] = None


class FolderResponse(BaseModel):
    id: str
    name: str
    icon: str
    color: str
    is_preset: bool
    preset_key: Optional[str] = None
    document_count: int
    created_at: str


class UserProfileRequest(BaseModel):
    full_name: Optional[str] = None
    phone: Optional[str] = None
    address_line_1: Optional[str] = None
    address_line_2: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    postcode: Optional[str] = None
    country: Optional[str] = None


# ─── VAULT ROUTES ─────────────────────────────────────────────────────────────
@api_router.post("/vault/analyze")
async def vault_analyze(req: VaultAnalyzeRequest, current_user=Depends(get_current_user)):
    """Analyze a file (image or document) and return structured extraction."""
    if not req.file_base64:
        raise HTTPException(status_code=400, detail="file_base64 is required")

    user_id = str(current_user["_id"])
    try:
        if req.file_type == "image":
            session_id = f"vault-analyze-{user_id}-{uuid.uuid4()}"
            chat = LlmChat(
                api_key=EMERGENT_LLM_KEY,
                session_id=session_id,
                system_message=DOCUMENT_EXTRACT_PROMPT,
            ).with_model("openai", "gpt-4o")
            image_content = ImageContent(image_base64=req.file_base64)
            response = await chat.send_message(
                UserMessage(
                    text="Extract all text and key information. Return only the JSON object.",
                    file_contents=[image_content],
                )
            )
            clean = response.strip()
            if clean.startswith("```"):
                clean = clean.split("```")[1]
                if clean.startswith("json"):
                    clean = clean[4:]
                clean = clean.strip()
            try:
                result = json_module.loads(clean)
            except json_module.JSONDecodeError:
                result = {
                    "document_type": req.document_type or "other",
                    "extracted_text": clean,
                    "key_clauses": [],
                    "parties": [],
                    "important_dates": [],
                    "financial_figures": [],
                    "summary": "Document text extracted.",
                }
        else:
            # File-based extraction
            data = base64.b64decode(req.file_base64)
            text = ""
            
            if req.file_type == "pdf":
                # First try regular text extraction
                text = extract_text_from_pdf(data)
                
                # If that returns empty (scanned PDF), try Vision OCR
                if not text.strip():
                    logger.info("PDF text extraction empty, attempting Vision OCR...")
                    text = await extract_text_from_pdf_with_vision(data, user_id)
                    
            elif req.file_type == "docx":
                text = extract_text_from_docx(data)
            elif req.file_type == "xlsx":
                text = extract_text_from_xlsx(data)
            else:
                raise HTTPException(status_code=400, detail=f"Unsupported file type: {req.file_type}")

            if not text.strip():
                raise HTTPException(status_code=422, detail="Could not extract text from this file. The file may be scanned or image-based. Please try scanning with the camera instead.")

            result = await analyze_text_with_llm(text, req.document_type or "other", user_id)

        return result

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Vault analyze error: {e}")
        raise HTTPException(status_code=500, detail="Analysis failed. Please ensure the file is not corrupted and try again.")


@api_router.post("/vault/save", response_model=VaultDocumentResponse)
async def vault_save(req: VaultSaveRequest, current_user=Depends(get_current_user)):
    """Save an analyzed document to the user's vault."""
    user_id = str(current_user["_id"])
    doc_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()

    # Validate folder belongs to user (if provided)
    folder_id = req.folder_id
    if folder_id:
        folder = await db.vault_folders.find_one({"_id": folder_id, "user_id": user_id})
        if not folder:
            raise HTTPException(status_code=400, detail="Invalid folder")

    doc = {
        "_id": doc_id,
        "user_id": user_id,
        "name": req.name.strip() or "Untitled Document",
        "document_type": req.document_type,
        "original_filename": req.original_filename or "",
        "file_type": req.file_type,
        "summary": req.summary,
        "extracted_text": req.extracted_text,
        "key_clauses": req.key_clauses,
        "parties": req.parties,
        "important_dates": req.important_dates,
        "financial_figures": req.financial_figures,
        "created_at": now,
        "folder_id": folder_id,
    }
    await db.vault_documents.insert_one(doc)
    return VaultDocumentResponse(**{**doc, "id": doc_id})


@api_router.get("/vault/documents", response_model=List[VaultDocumentResponse])
async def vault_list(folder_id: Optional[str] = None, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    query: Dict[str, Any] = {"user_id": user_id}
    if folder_id == "unfiled":
        query["$or"] = [{"folder_id": {"$exists": False}}, {"folder_id": None}]
    elif folder_id:
        query["folder_id"] = folder_id
    docs = await db.vault_documents.find(query).sort("created_at", -1).to_list(500)
    return [VaultDocumentResponse(**{**d, "id": str(d["_id"])}) for d in docs]


@api_router.get("/vault/documents/{doc_id}", response_model=VaultDocumentResponse)
async def vault_get(doc_id: str, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    doc = await db.vault_documents.find_one({"_id": doc_id, "user_id": user_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return VaultDocumentResponse(**{**doc, "id": str(doc["_id"])})


@api_router.delete("/vault/documents/{doc_id}")
async def vault_delete(doc_id: str, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    result = await db.vault_documents.delete_one({"_id": doc_id, "user_id": user_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"success": True}


@api_router.patch("/vault/documents/{doc_id}")
async def vault_rename(doc_id: str, req: VaultRenameRequest, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    result = await db.vault_documents.update_one(
        {"_id": doc_id, "user_id": user_id},
        {"$set": {"name": req.name.strip()}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"success": True}


@api_router.patch("/vault/documents/{doc_id}/move")
async def vault_move(doc_id: str, req: VaultMoveRequest, current_user=Depends(get_current_user)):
    """Move a vault document into a folder (or unfile it with folder_id=null)."""
    user_id = str(current_user["_id"])
    if req.folder_id:
        folder = await db.vault_folders.find_one({"_id": req.folder_id, "user_id": user_id})
        if not folder:
            raise HTTPException(status_code=400, detail="Invalid folder")
    result = await db.vault_documents.update_one(
        {"_id": doc_id, "user_id": user_id},
        {"$set": {"folder_id": req.folder_id}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"success": True, "folder_id": req.folder_id}


# ─── VAULT FOLDER ROUTES ─────────────────────────────────────────────────────
@api_router.get("/vault/folders", response_model=List[FolderResponse])
async def list_folders(current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    folders = await ensure_preset_folders(user_id)
    # Compute document counts in one aggregation
    pipeline = [
        {"$match": {"user_id": user_id, "folder_id": {"$ne": None}}},
        {"$group": {"_id": "$folder_id", "count": {"$sum": 1}}},
    ]
    counts_agg = await db.vault_documents.aggregate(pipeline).to_list(500)
    counts = {c["_id"]: c["count"] for c in counts_agg}
    return [
        FolderResponse(
            id=str(f["_id"]),
            name=f["name"],
            icon=f.get("icon", "folder"),
            color=f.get("color", "#5AC8FA"),
            is_preset=f.get("is_preset", False),
            preset_key=f.get("preset_key"),
            document_count=counts.get(str(f["_id"]), 0),
            created_at=f.get("created_at", ""),
        )
        for f in folders
    ]


@api_router.post("/vault/folders", response_model=FolderResponse)
async def create_folder(req: FolderCreateRequest, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Folder name is required")
    folder_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    folder = {
        "_id": folder_id,
        "user_id": user_id,
        "name": name,
        "icon": req.icon or "folder",
        "color": req.color or "#5AC8FA",
        "is_preset": False,
        "preset_key": None,
        "created_at": now,
    }
    await db.vault_folders.insert_one(folder)
    return FolderResponse(
        id=folder_id, name=name, icon=folder["icon"], color=folder["color"],
        is_preset=False, preset_key=None, document_count=0, created_at=now,
    )


@api_router.patch("/vault/folders/{folder_id}")
async def update_folder(folder_id: str, req: FolderUpdateRequest, current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    folder = await db.vault_folders.find_one({"_id": folder_id, "user_id": user_id})
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    update_fields: Dict[str, Any] = {}
    if req.name is not None and req.name.strip():
        update_fields["name"] = req.name.strip()
    if req.icon is not None:
        update_fields["icon"] = req.icon
    if req.color is not None:
        update_fields["color"] = req.color
    if update_fields:
        await db.vault_folders.update_one({"_id": folder_id}, {"$set": update_fields})
    return {"success": True}


@api_router.delete("/vault/folders/{folder_id}")
async def delete_folder(folder_id: str, current_user=Depends(get_current_user)):
    """Delete a folder. Documents inside become unfiled. Preset folders cannot be deleted."""
    user_id = str(current_user["_id"])
    folder = await db.vault_folders.find_one({"_id": folder_id, "user_id": user_id})
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    if folder.get("is_preset"):
        raise HTTPException(status_code=400, detail="Preset folders cannot be deleted")
    # Unfile all docs in this folder
    await db.vault_documents.update_many(
        {"user_id": user_id, "folder_id": folder_id},
        {"$set": {"folder_id": None}}
    )
    await db.vault_folders.delete_one({"_id": folder_id})
    return {"success": True}


# ─── USER PROFILE ROUTES ──────────────────────────────────────────────────────
@api_router.get("/users/profile")
async def get_profile(current_user=Depends(get_current_user)):
    personal_info = current_user.get("personal_info", {})
    return {
        "id": str(current_user["_id"]),
        "email": current_user["email"],
        "full_name": current_user.get("full_name", ""),
        "subscription_tier": current_user.get("subscription_tier", "free"),
        "letter_credits": current_user.get("letter_credits", 0),
        "personal_info": personal_info,
    }


@api_router.put("/users/profile")
async def update_profile(req: UserProfileRequest, current_user=Depends(get_current_user)):
    update_fields: Dict[str, Any] = {}
    if req.full_name is not None:
        update_fields["full_name"] = req.full_name.strip()
    
    personal_info = current_user.get("personal_info", {})
    info_fields = ["phone", "address_line_1", "address_line_2", "city", "state", "postcode", "country"]
    for field in info_fields:
        val = getattr(req, field)
        if val is not None:
            personal_info[field] = val.strip()
    
    update_fields["personal_info"] = personal_info
    
    await db.users.update_one(
        {"_id": current_user["_id"]},
        {"$set": update_fields}
    )
    updated = await db.users.find_one({"_id": current_user["_id"]})
    return {
        "id": str(updated["_id"]),
        "email": updated["email"],
        "full_name": updated.get("full_name", ""),
        "subscription_tier": updated.get("subscription_tier", "free"),
        "letter_credits": updated.get("letter_credits", 0),
        "personal_info": updated.get("personal_info", {}),
    }



class DocumentExtractRequest(BaseModel):
    image_base64: str
    image_type: str = "image/jpeg"
    document_type: Optional[str] = "other"


DOCUMENT_EXTRACT_PROMPT = """You are an expert legal document processing specialist with OCR capabilities.

Extract all information from the provided document image and return a JSON object with EXACTLY these fields:
{
  "document_type": "one of: custody_order, lease_agreement, insurance_policy, employment_contract, receipt, legal_notice, other",
  "extracted_text": "complete verbatim text from the document preserving structure, headings, numbered sections, signatures",
  "key_clauses": ["most legally significant provision 1", "provision 2", ...],
  "parties": ["full name or entity 1", "full name 2"],
  "important_dates": ["e.g. Effective Date: 1 Jan 2024", "Lease End: 31 Dec 2024"],
  "financial_figures": ["e.g. Monthly Rent: $1,200", "Security Deposit: $2,400"],
  "summary": "2-3 sentence plain English summary of what this document is and its most important points"
}

Rules:
- Return ONLY the raw JSON object with no other text, no markdown code blocks
- If a field has no data, use [] for arrays and "" for strings
- key_clauses: extract the 5-10 most legally significant provisions only
- Be thorough — extract ALL visible text including fine print
"""


@api_router.post("/documents/extract")
async def extract_document(req: DocumentExtractRequest, current_user=Depends(get_current_user)):
    if not req.image_base64:
        raise HTTPException(status_code=400, detail="image_base64 is required")

    try:
        session_id = f"ocr-{current_user['_id']}-{uuid.uuid4()}"
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=session_id,
            system_message=DOCUMENT_EXTRACT_PROMPT,
        ).with_model("openai", "gpt-4o")

        image_content = ImageContent(image_base64=req.image_base64)

        response = await chat.send_message(
            UserMessage(
                text="Extract all text and key information from this document image. Return only the JSON object.",
                file_contents=[image_content],
            )
        )

        # Strip markdown code fences if present
        clean = response.strip()
        if clean.startswith("```"):
            clean = clean.split("```")[1]
            if clean.startswith("json"):
                clean = clean[4:]
            clean = clean.strip()

        import json
        try:
            result = json.loads(clean)
        except json.JSONDecodeError:
            # Fallback: return raw text if JSON parsing fails
            result = {
                "document_type": req.document_type or "other",
                "extracted_text": clean,
                "key_clauses": [],
                "parties": [],
                "important_dates": [],
                "financial_figures": [],
                "summary": "Document text extracted successfully.",
            }

        logger.info(f"Document extracted for user {current_user['_id']}, type: {result.get('document_type')}")
        return result

    except Exception as e:
        logger.error(f"Document extraction error: {e}")
        raise HTTPException(status_code=500, detail="Document extraction failed. Please ensure the image is clear and try again.")


# ─── HEALTH ───────────────────────────────────────────────────────────────────
@api_router.get("/")
async def root():
    return {"message": "MyKaren API running"}


# ─── Ask MyKaren AI — category-grounded chat ────────────────────────────────
class AskQuestionRequest(BaseModel):
    question: str
    vault_doc_ids: List[str] = []


@api_router.get("/ask/quota")
async def ask_get_quota(current_user=Depends(get_current_user)):
    """Read-only quota snapshot for the Ask AI feature."""
    return await ask_service.get_quota_snapshot(current_user)


@api_router.get("/ask/{category}")
async def ask_get_thread(category: str, current_user=Depends(get_current_user)):
    """Fetch the rolling thread for a (user, category)."""
    user_id = current_user["_id"]
    thread = await ask_service.get_thread(db, user_id, category)
    quota = await ask_service.get_quota_snapshot(current_user)
    # Surface what vault docs would be auto-attached, so the UI can show them.
    auto_docs = await ask_service.fetch_auto_vault_docs(db, user_id, category, limit=4)
    return {
        **thread,
        "quota": quota,
        "auto_vault_docs": [
            {"id": d["id"], "filename": d["filename"]} for d in auto_docs
        ],
    }


@api_router.post("/ask/{category}")
async def ask_post_question(
    category: str,
    req: AskQuestionRequest,
    current_user=Depends(get_current_user),
):
    """Send a question to the AI advisor for this category."""
    if not (req.question or "").strip():
        raise HTTPException(status_code=400, detail="Question cannot be empty.")
    try:
        result = await ask_service.ask_question(
            db,
            current_user,
            category,
            req.question,
            explicit_doc_ids=req.vault_doc_ids or None,
            use_auto_vault=True,
        )
        return result
    except ValueError as e:
        msg = str(e)
        if msg == "quota_exceeded":
            raise HTTPException(
                status_code=402,
                detail="You've used all 25 free questions this month. Upgrade to PRO for unlimited.",
            )
        if msg == "empty_question":
            raise HTTPException(status_code=400, detail="Question cannot be empty.")
        raise HTTPException(status_code=400, detail=msg)
    except Exception as e:
        logger.error(f"ask endpoint error: {e}")
        raise HTTPException(status_code=500, detail="Failed to get an answer. Please try again.")


@api_router.delete("/ask/{category}")
async def ask_clear_thread(category: str, current_user=Depends(get_current_user)):
    """Clear the rolling thread for this category."""
    await ask_service.clear_thread(db, current_user["_id"], category)
    return {"ok": True, "category": category}


app.include_router(api_router)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
