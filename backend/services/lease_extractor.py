"""Lease clause extractor — Stage B of the RAG pipeline.

Given the OCR'd text of a lease document (already in vault_documents),
run a one-shot extraction prompt on GPT-4o-mini and return structured JSON.
Results are cached on the vault_documents document under `lease_extraction`
so regenerate is free.
"""
from __future__ import annotations
import os
import json
import hashlib
import logging
import uuid
from typing import Dict, Any, List, Optional
from emergentintegrations.llm.chat import LlmChat, UserMessage

logger = logging.getLogger(__name__)

EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")

LEASE_EXTRACTOR_SYSTEM_PROMPT = """You are a legal document parser specialised in residential lease agreements.

Given the FULL TEXT of a lease (which may be partial / OCR-noisy), extract the following fields. 
For each field, return EXACT QUOTED text from the lease where possible — do not paraphrase, summarise, 
or invent. If a field is not found in the document, return null for that field. Do NOT guess.

Return a single JSON object (no markdown fences, no commentary) with this exact shape:

{
  "repair_duties": string | null,
  "tenant_notice_requirements": string | null,
  "landlord_timeline_to_fix": string | null,
  "remedies_for_breach": string | null,
  "lease_start_date": string | null,
  "lease_end_date": string | null,
  "monthly_rent": string | null,
  "security_deposit": string | null,
  "governing_law": string | null,
  "landlord_name": string | null,
  "property_address": string | null,
  "tenant_names": string[] | null
}

Rules:
- Use exact quotes from the lease for every text field.
- Dates can be normalised to YYYY-MM-DD if obvious; otherwise quote verbatim.
- governing_law = the U.S. state or country named in the lease's governing-law / jurisdiction clause.
- If you are uncertain whether a clause matches a field, return null rather than guessing.
- Output ONLY the JSON object. No explanatory text.
"""


def _hash_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()[:16]


async def extract_lease_clauses(
    extracted_text: str,
    cached_extraction: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Run the extraction prompt on the lease's OCR text.

    `cached_extraction` is the previous result on the vault doc (if any).
    If its source_hash matches the current text hash, we skip the LLM call.
    Returns:
        {
            "clauses": {...},   # the JSON shape above
            "source_hash": "...",
            "model": "gpt-4o-mini",
            "cached": bool,
        }
    """
    text = (extracted_text or "").strip()
    if not text:
        return {"clauses": {}, "source_hash": "", "model": "", "cached": False, "error": "empty_text"}

    source_hash = _hash_text(text)
    if cached_extraction and cached_extraction.get("source_hash") == source_hash and cached_extraction.get("clauses"):
        logger.info("lease_extractor: cache hit (hash=%s)", source_hash)
        return {**cached_extraction, "cached": True}

    # Trim huge leases to prevent token blow-up. 18k chars ≈ 4500 tokens.
    trimmed = text[:18000]

    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"lease-extract-{uuid.uuid4()}",
            system_message=LEASE_EXTRACTOR_SYSTEM_PROMPT,
        ).with_model("openai", "gpt-4o-mini")
        raw = await chat.send_message(UserMessage(
            text=f"LEASE TEXT:\n\n{trimmed}\n\nReturn the JSON object now."
        ))
    except Exception as e:
        logger.error("lease_extractor: LLM call failed: %s", e)
        return {"clauses": {}, "source_hash": source_hash, "model": "gpt-4o-mini",
                "cached": False, "error": f"llm_error: {str(e)[:120]}"}

    # Strip ``` fences if the model relapsed
    raw_str = (raw or "").strip()
    if raw_str.startswith("```"):
        raw_str = raw_str.strip("`")
        # Remove leading 'json' tag if present
        if raw_str.lower().startswith("json"):
            raw_str = raw_str[4:].strip()

    clauses: Dict[str, Any] = {}
    try:
        clauses = json.loads(raw_str)
        if not isinstance(clauses, dict):
            raise ValueError("not a json object")
    except Exception as e:
        logger.warning("lease_extractor: JSON parse failed (%s). Raw: %s", e, raw_str[:200])
        return {"clauses": {}, "source_hash": source_hash, "model": "gpt-4o-mini",
                "cached": False, "error": "parse_failed", "raw": raw_str[:500]}

    return {
        "clauses": clauses,
        "source_hash": source_hash,
        "model": "gpt-4o-mini",
        "cached": False,
    }


def format_clauses_for_prompt(clauses: Dict[str, Any]) -> str:
    """Render the extracted JSON as a human-readable block for the letter prompt."""
    if not clauses:
        return "(No lease was attached, or no relevant clauses could be extracted.)"
    lines: List[str] = []
    label_map = {
        "property_address": "Property",
        "landlord_name": "Landlord (per lease)",
        "tenant_names": "Tenants (per lease)",
        "lease_start_date": "Lease start",
        "lease_end_date": "Lease end",
        "monthly_rent": "Monthly rent",
        "security_deposit": "Security deposit",
        "governing_law": "Governing law (per lease)",
        "repair_duties": "Landlord's repair duties (verbatim from lease)",
        "tenant_notice_requirements": "Tenant's notice obligation (verbatim from lease)",
        "landlord_timeline_to_fix": "Landlord's repair deadline (verbatim from lease)",
        "remedies_for_breach": "Tenant's remedies on breach (verbatim from lease)",
    }
    for key, label in label_map.items():
        val = clauses.get(key)
        if val is None or val == "":
            continue
        if isinstance(val, list):
            val = ", ".join(str(v) for v in val if v)
            if not val:
                continue
        lines.append(f"- {label}: {val}")
    return "\n".join(lines) if lines else "(No matching clauses found in attached lease.)"
