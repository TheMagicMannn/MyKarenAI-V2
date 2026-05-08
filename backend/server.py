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


class LetterGenerateRequest(BaseModel):
    category: str
    form_data: Dict[str, Any]


class LetterResponse(BaseModel):
    id: str
    category: str
    title: str
    letter_text: str
    created_at: str
    form_data: Dict[str, Any]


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

    system_prompt = CATEGORY_PROMPTS.get(req.category, CATEGORY_PROMPTS["other"])

    # Build user message from form data
    form_lines = []
    for key, value in req.form_data.items():
        if value:
            label = key.replace("_", " ").title()
            form_lines.append(f"{label}: {value}")
    form_text = "\n".join(form_lines)

    user_message_text = f"""Please draft a complete, formal complaint letter using the following details:

{form_text}

The letter should be professional, firm, and cite the relevant laws. Include all standard letter formatting (sender details placeholder, date, recipient address placeholder, subject line, body paragraphs, closing signature placeholder). Make it comprehensive and ready to send."""

    # Inject user's personal info as sender details
    personal_info = current_user.get("personal_info", {})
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
    letter_doc = {
        "_id": letter_id,
        "user_id": user_id,
        "category": req.category,
        "title": CATEGORY_TITLES.get(req.category, "Complaint Letter"),
        "letter_text": letter_text,
        "form_data": req.form_data,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.letters.insert_one(letter_doc)

    return LetterResponse(
        id=letter_id,
        category=req.category,
        title=CATEGORY_TITLES.get(req.category, "Complaint Letter"),
        letter_text=letter_text,
        created_at=letter_doc["created_at"],
        form_data=req.form_data,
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
    )


# ─── CUSTODY CHAT ─────────────────────────────────────────────────────────────
@api_router.post("/custody/chat", response_model=CustodyChatResponse)
async def custody_chat(req: CustodyChatRequest, current_user=Depends(get_current_user)):
    subscription_tier = current_user.get("subscription_tier", "free")
    if subscription_tier not in ("family", "consumer"):
        raise HTTPException(status_code=402, detail="Family Plan required for Custody Copilot")

    session_id = req.session_id or f"custody-{current_user['_id']}-{uuid.uuid4()}"

    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=session_id,
            system_message=CATEGORY_PROMPTS["custody"],
        ).with_model("openai", "gpt-4o-mini")

        response = await chat.send_message(UserMessage(text=req.message))

        return CustodyChatResponse(reply=response, session_id=session_id)

    except Exception as e:
        logger.error(f"Custody chat error: {e}")
        raise HTTPException(status_code=500, detail="Chat service unavailable. Please try again.")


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


# ─── FILE TEXT EXTRACTION HELPERS ────────────────────────────────────────────
def extract_text_from_pdf(data: bytes) -> str:
    try:
        import PyPDF2
        reader = PyPDF2.PdfReader(io.BytesIO(data))
        pages = []
        for i, page in enumerate(reader.pages):
            if i >= 50:  # Max 50 pages
                break
            t = page.extract_text()
            if t:
                pages.append(t)
        return "\n\n".join(pages)[:15000]
    except Exception as e:
        logger.warning(f"PDF extraction error: {e}")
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
    file_type: str = "image"  # image | pdf | docx | xlsx
    summary: str = ""
    extracted_text: str = ""
    key_clauses: List[str] = []
    parties: List[str] = []
    important_dates: List[str] = []
    financial_figures: List[str] = []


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


class VaultRenameRequest(BaseModel):
    name: str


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
            if req.file_type == "pdf":
                text = extract_text_from_pdf(data)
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
    }
    await db.vault_documents.insert_one(doc)
    return VaultDocumentResponse(**{**doc, "id": doc_id})


@api_router.get("/vault/documents", response_model=List[VaultDocumentResponse])
async def vault_list(current_user=Depends(get_current_user)):
    user_id = str(current_user["_id"])
    docs = await db.vault_documents.find({"user_id": user_id}).sort("created_at", -1).to_list(200)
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


app.include_router(api_router)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
