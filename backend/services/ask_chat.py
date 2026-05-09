"""Ask MyKaren AI — category-grounded Q&A chat.

Architecture:
- Single rolling thread per (user_id, category) stored in `ask_chats`.
- Each call retrieves: state-law citations (from legal_retriever) +
  vault docs (auto from category preset folder, plus any user-attached).
- GPT-4o-mini answers with strict grounding rules.
- Quota: 25 questions/calendar-month for free tier, unlimited for PRO.
"""
from __future__ import annotations
import os
import uuid
import logging
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional

from emergentintegrations.llm.chat import LlmChat, UserMessage

from services.legal_retriever import retrieve_statutes

logger = logging.getLogger(__name__)
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")

FREE_TIER_MONTHLY_QUOTA = 25

# ─── Category context ──────────────────────────────────────────────────────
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

CATEGORY_ROLE = {
    "landlord": "tenant-rights advisor specialising in residential landlord-tenant law",
    "custody": "co-parenting and family-law advisor (custody, visitation, child support)",
    "insurance": "consumer health-insurance advocate (coverage disputes, denials, appeals)",
    "work": "employee-rights advisor (wrongful termination, retaliation, wage theft, discrimination)",
    "banned": "consumer-rights advisor (account bans, service suspensions, unfair business practices)",
    "flight": "airline passenger rights advisor (flight delays, cancellations, EC261, DOT regulations)",
    "product": "consumer-rights advisor (faulty goods, refunds, warranties, breach of warranty)",
    "other": "general consumer-rights advisor",
}

CATEGORY_TITLE = {
    "landlord": "Landlord & Lease",
    "custody": "Custody & Co-Parenting",
    "insurance": "Insurance Denial",
    "work": "Workplace",
    "banned": "Service Ban",
    "flight": "Flight & Travel",
    "product": "Faulty Product",
    "other": "Other Issue",
}


def _system_prompt(category: str, jurisdiction_label: str, is_default_fallback: bool) -> str:
    role = CATEGORY_ROLE.get(category, CATEGORY_ROLE["other"])
    fallback = ""
    if is_default_fallback:
        fallback = (
            "\n\nIMPORTANT: State-specific statutes for this user's jurisdiction are NOT in MyKaren's "
            "curated corpus. The SOURCES below are GENERIC US common-law / federal references. You "
            "MUST tell the user this once at the start of your first answer in this thread, and "
            "recommend they verify with a local attorney or relevant ombudsman."
        )
    return f"""You are MyKaren AI's "{CATEGORY_TITLE.get(category, 'Help')}" advisor — a {role}.

You answer the user's questions based on:
1. SOURCES — a list of statutes/laws curated by MyKaren (only these may be cited as law).
2. USER DOCUMENTS — text extracted from the user's own uploaded documents (lease, policy, contract, etc.).
3. The conversation history.

ABSOLUTE GROUNDING RULES (non-negotiable):
- Cite ONLY the statutes in the SOURCES section. NEVER invent a statute, code section, or case name.
  If you don't have a source on a point, say "I don't have a specific statute on this in your jurisdiction"
  rather than guessing.
- Quote USER DOCUMENTS verbatim where you reference them. If the user asks "what does my lease say
  about X?", you must read the document text and quote the relevant clause exactly. If it isn't in the
  documents provided, say so explicitly.
- You are NOT a lawyer. End each answer with one short sentence reminding the user this is self-help
  guidance, not legal advice.
- The user's jurisdiction is: {jurisdiction_label}.{fallback}

STYLE:
- Direct, plain-language answers. Bullet points where they help.
- ~150–350 words per answer; longer only if the user explicitly asks for detail.
- If the question is outside this category (e.g. they ask a flight question in the Landlord chat),
  politely redirect them to switch categories rather than guessing.
- If the question is genuinely outside legal advisory scope (medical, technical, etc.), say so.
"""


def _format_sources_block(citations: List[Dict[str, Any]]) -> str:
    if not citations:
        return "(No curated statutes available for this category in this jurisdiction.)"
    return "\n".join([
        f"- {c.get('citation', '')}: {c.get('text', '')}"
        for c in citations
    ])


def _format_docs_block(docs: List[Dict[str, Any]]) -> str:
    if not docs:
        return "(No user documents attached for this question.)"
    parts: List[str] = []
    for d in docs:
        name = d.get("filename") or d.get("name") or "document"
        text = (d.get("extracted_text") or "").strip()
        if not text:
            continue
        # Trim each doc to keep prompt tight
        snippet = text[:5000]
        parts.append(f"### Document: {name}\n{snippet}")
    return "\n\n".join(parts) if parts else "(Attached documents had no extracted text.)"


def _now_month_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


async def check_and_increment_quota(db, user: Dict[str, Any]) -> Dict[str, Any]:
    """Returns {allowed: bool, remaining: int, limit: int, tier: str, reset_at: str}.

    PRO/family tiers are unlimited. Free tier: 25/calendar-month, calendar-month rollover.
    Increments the count if allowed.
    """
    tier = (user.get("subscription_tier") or "free").lower()
    if tier in {"pro", "family", "premium"}:
        return {
            "allowed": True,
            "remaining": -1,  # -1 → unlimited
            "limit": -1,
            "tier": tier,
            "reset_at": "",
        }

    current_month = _now_month_key()
    quota = user.get("ask_quota") or {}
    used = int(quota.get("used", 0)) if quota.get("month") == current_month else 0
    limit = FREE_TIER_MONTHLY_QUOTA
    remaining = max(0, limit - used)

    if used >= limit:
        # Compute next reset (first of next month)
        from calendar import monthrange
        now = datetime.now(timezone.utc)
        if now.month == 12:
            reset = datetime(now.year + 1, 1, 1, tzinfo=timezone.utc)
        else:
            reset = datetime(now.year, now.month + 1, 1, tzinfo=timezone.utc)
        return {
            "allowed": False,
            "remaining": 0,
            "limit": limit,
            "tier": tier,
            "reset_at": reset.isoformat(),
        }

    # Increment
    await db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"ask_quota": {"month": current_month, "used": used + 1}}},
    )
    return {
        "allowed": True,
        "remaining": remaining - 1,
        "limit": limit,
        "tier": tier,
        "reset_at": "",
    }


async def get_quota_snapshot(user: Dict[str, Any]) -> Dict[str, Any]:
    """Read-only: current quota state, no increment."""
    tier = (user.get("subscription_tier") or "free").lower()
    if tier in {"pro", "family", "premium"}:
        return {"used": 0, "limit": -1, "remaining": -1, "tier": tier}
    quota = user.get("ask_quota") or {}
    current_month = _now_month_key()
    used = int(quota.get("used", 0)) if quota.get("month") == current_month else 0
    return {
        "used": used,
        "limit": FREE_TIER_MONTHLY_QUOTA,
        "remaining": max(0, FREE_TIER_MONTHLY_QUOTA - used),
        "tier": tier,
    }


async def fetch_auto_vault_docs(db, user_id: str, category: str, limit: int = 4) -> List[Dict[str, Any]]:
    """Pull the user's vault docs from the preset folder for this category."""
    preset_key = CATEGORY_TO_PRESET.get(category)
    if not preset_key:
        return []
    folder = await db.vault_folders.find_one({
        "user_id": user_id, "preset_key": preset_key,
    })
    if not folder:
        return []
    cursor = db.vault_documents.find({
        "user_id": user_id,
        "folder_id": folder.get("_id"),
        "extracted_text": {"$exists": True, "$ne": ""},
    }).sort("created_at", -1).limit(limit)
    docs = await cursor.to_list(limit)
    return [
        {
            "id": str(d.get("_id")),
            "filename": d.get("filename") or d.get("name") or "document",
            "extracted_text": d.get("extracted_text", ""),
        }
        for d in docs
    ]


async def fetch_attached_docs(db, user_id: str, doc_ids: List[str]) -> List[Dict[str, Any]]:
    """Pull specific vault docs by id (must belong to user)."""
    if not doc_ids:
        return []
    cursor = db.vault_documents.find({
        "user_id": user_id,
        "_id": {"$in": doc_ids},
        "extracted_text": {"$exists": True, "$ne": ""},
    })
    docs = await cursor.to_list(20)
    return [
        {
            "id": str(d.get("_id")),
            "filename": d.get("filename") or d.get("name") or "document",
            "extracted_text": d.get("extracted_text", ""),
        }
        for d in docs
    ]


async def ask_question(
    db,
    user: Dict[str, Any],
    category: str,
    question: str,
    explicit_doc_ids: Optional[List[str]] = None,
    use_auto_vault: bool = True,
) -> Dict[str, Any]:
    """Run a single Q&A turn. Persists to ask_chats. Returns the assistant message
    + sources + docs used + updated quota.

    Raises ValueError("quota_exceeded") if the user has run out of monthly questions.
    """
    user_id = user["_id"]
    if category not in CATEGORY_ROLE:
        category = "other"
    question = (question or "").strip()
    if not question:
        raise ValueError("empty_question")

    # ── Quota gate ──────────────────────────────────────────────────────────
    quota = await check_and_increment_quota(db, user)
    if not quota["allowed"]:
        raise ValueError("quota_exceeded")

    # ── Retrieve sources (state law) ────────────────────────────────────────
    pinfo = user.get("personal_info") or {}
    retrieval = retrieve_statutes(
        category=category,
        country=pinfo.get("country", ""),
        state=pinfo.get("state", ""),
        complaint_text=question,
        top_k=8,
    )

    # ── Gather docs ─────────────────────────────────────────────────────────
    docs: List[Dict[str, Any]] = []
    if explicit_doc_ids:
        docs = await fetch_attached_docs(db, user_id, explicit_doc_ids)

    if use_auto_vault and not docs:
        # Only auto-fetch if user didn't already attach something specific
        docs = await fetch_auto_vault_docs(db, user_id, category, limit=3)

    # ── Load thread (last 10 messages for context) ─────────────────────────
    thread = await db.ask_chats.find_one({"user_id": user_id, "category": category})
    if not thread:
        thread = {
            "_id": str(uuid.uuid4()),
            "user_id": user_id,
            "category": category,
            "messages": [],
            "created_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        await db.ask_chats.insert_one(thread)
    history = thread.get("messages", [])[-10:]  # last 10 turns

    # ── Build prompt ────────────────────────────────────────────────────────
    system_msg = _system_prompt(
        category, retrieval["jurisdiction_label"], retrieval["is_default_fallback"]
    )

    sources_block = _format_sources_block(retrieval["items"])
    docs_block = _format_docs_block(docs)

    history_block = ""
    if history:
        lines = []
        for m in history:
            role = m.get("role", "user").upper()
            content = (m.get("content") or "")[:2000]
            lines.append(f"{role}: {content}")
        history_block = "PREVIOUS CONVERSATION (most recent last):\n" + "\n\n".join(lines)

    user_msg_text = "\n\n".join(filter(None, [
        history_block,
        f"SOURCES (cite only from this list):\n{sources_block}",
        f"USER DOCUMENTS:\n{docs_block}",
        f"USER QUESTION: {question}",
    ]))

    # ── LLM call ───────────────────────────────────────────────────────────
    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"ask-{user_id}-{category}-{uuid.uuid4()}",
            system_message=system_msg,
        ).with_model("openai", "gpt-4o-mini")
        answer = await chat.send_message(UserMessage(text=user_msg_text))
    except Exception as e:
        logger.error("ask_chat: LLM error: %s", e)
        # Refund the quota since we failed
        if quota["limit"] > 0:
            current_month = _now_month_key()
            await db.users.update_one(
                {"_id": user_id},
                {"$inc": {"ask_quota.used": -1}},
            )
        raise

    answer = (answer or "").strip()

    # ── Persist messages ────────────────────────────────────────────────────
    now_iso = datetime.now(timezone.utc).isoformat()
    user_message = {
        "id": str(uuid.uuid4()),
        "role": "user",
        "content": question,
        "timestamp": now_iso,
        "vault_doc_ids": [d["id"] for d in docs],
    }
    assistant_message = {
        "id": str(uuid.uuid4()),
        "role": "assistant",
        "content": answer,
        "timestamp": now_iso,
        "citations": retrieval["items"],
        "jurisdiction_label": retrieval["jurisdiction_label"],
        "is_default_fallback": retrieval["is_default_fallback"],
        "vault_docs_used": [
            {"id": d["id"], "filename": d["filename"]} for d in docs
        ],
    }
    await db.ask_chats.update_one(
        {"_id": thread["_id"]},
        {
            "$push": {"messages": {"$each": [user_message, assistant_message]}},
            "$set": {"updated_at": now_iso},
        },
    )

    # Refresh quota for return
    fresh_user = await db.users.find_one({"_id": user_id})
    quota_after = await get_quota_snapshot(fresh_user or user)

    return {
        "user_message": user_message,
        "assistant_message": assistant_message,
        "quota": quota_after,
    }


async def get_thread(db, user_id: str, category: str) -> Dict[str, Any]:
    if category not in CATEGORY_ROLE:
        category = "other"
    thread = await db.ask_chats.find_one({"user_id": user_id, "category": category})
    if not thread:
        return {
            "category": category,
            "title": CATEGORY_TITLE.get(category, "Ask MyKaren"),
            "messages": [],
            "updated_at": "",
        }
    return {
        "category": category,
        "title": CATEGORY_TITLE.get(category, "Ask MyKaren"),
        "messages": thread.get("messages", []),
        "updated_at": thread.get("updated_at", ""),
    }


async def clear_thread(db, user_id: str, category: str) -> None:
    if category not in CATEGORY_ROLE:
        category = "other"
    await db.ask_chats.delete_one({"user_id": user_id, "category": category})
