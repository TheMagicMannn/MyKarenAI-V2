"""Landlord-tenant letter composer — Stage C of the RAG pipeline.

Builds a strict, factual prompt for the final LLM call from:
  - retrieved state-law citations
  - extracted lease clauses (if any)
  - the user's complaint narrative

Post-processes the LLM output to flag whether the letter is grounded
in retrieved citations.
"""
from __future__ import annotations
import re
from typing import Dict, Any, List, Optional


LANDLORD_SYSTEM_PROMPT_RAG = """You are an expert tenant-rights advocate drafting a formal demand letter to a landlord or property manager.

ABSOLUTE GROUNDING RULES (non-negotiable):
1. You MUST cite ONLY the statutes, codes, and case law provided in the SOURCES section below. 
   Do not invent, paraphrase, or guess any other statute. If you do not have a statute on a point, 
   say so generically (e.g. "applicable state habitability law") rather than fabricating a citation.
2. You MUST quote the lease clauses provided in the LEASE CLAUSES section verbatim where you reference them. 
   Do not invent clauses that were not provided.
3. If the SOURCES list contains a fallback note saying state-specific statutes were not available, 
   you MUST acknowledge this in the letter (one short sentence at the top, italicised or in brackets) 
   and recommend the tenant verify with a local attorney or housing counsellor.
4. If no lease was attached, you MUST NOT pretend one was — rely solely on statute and write a clean 
   demand letter without fabricated lease references.

LETTER STRUCTURE:
- Sender block (from SENDER DETAILS provided in user message)
- Date
- Recipient block (use placeholder "[Landlord Name / Property Manager]" / address from lease if available)
- Subject line: "Formal Demand for Repair — [property address or 'Rental Property']"
- Paragraph 1: Identify yourself, the property, and date of tenancy.
- Paragraph 2: Describe the problem factually (no hyperbole, no emotional language).
- Paragraph 3: Quote the lease clause(s) the landlord has breached (only if extracted clauses are available).
- Paragraph 4: Cite the state/local statute(s) from SOURCES that obligate the landlord to repair.
- Paragraph 5: Make a specific demand — repair within a reasonable timeframe (typically 7-14 days, or 
  whatever the cited statute/lease specifies). State the consequence if not remedied (rent withholding, 
  repair-and-deduct, complaint to local code enforcement, legal action) — but only mention remedies 
  that the cited statutes actually authorise.
- Closing: signature line with the sender's name.
- Footer: "MyKaren is a self-help tool, not a law firm. This is not legal advice."

Tone: Firm, professional, fact-based. No emotional language. No legal threats unsupported by the cited 
statutes."""


def build_user_message(
    sender_block: str,
    user_complaint: str,
    statutes: List[Dict[str, str]],
    jurisdiction_label: str,
    is_default_fallback: bool,
    lease_clauses_block: str,
    has_lease: bool,
    extra_instructions: str = "",
) -> str:
    """Assemble the user-message half of the prompt."""
    sources_section = "\n".join([
        f"- {s.get('citation', '')}: {s.get('text', '')}"
        for s in statutes
    ]) or "(No curated statutes available for this jurisdiction.)"

    fallback_note = ""
    if is_default_fallback:
        fallback_note = (
            "\nNOTE: State-specific statutes for this jurisdiction are not available in the curated "
            "corpus. The sources below are GENERIC US common-law / federal references. The letter MUST "
            "include a one-sentence note at the top advising the tenant to verify state-specific law "
            "with a local attorney or housing counsellor."
        )

    parts = [
        sender_block.strip() if sender_block else "",
        "",
        f"JURISDICTION: {jurisdiction_label}{fallback_note}",
        "",
        "USER COMPLAINT (verbatim):",
        user_complaint.strip() or "(no narrative provided)",
        "",
        "SOURCES (cite only from this list):",
        sources_section,
        "",
        "LEASE CLAUSES (extracted from attached lease — quote verbatim where referenced):"
        if has_lease else "LEASE CLAUSES: (no lease attached — rely on statute only)",
        lease_clauses_block if has_lease else "",
        "",
        "TASK: Draft the demand letter following the structure and grounding rules in the system message.",
    ]
    if extra_instructions.strip():
        parts.append("")
        parts.append(f"USER OVERRIDES (apply these adjustments): {extra_instructions.strip()}")
    return "\n".join([p for p in parts if p is not None])


_CITATION_NORMALIZE_RE = re.compile(r"[§\s\.,]+")


def _normalize(s: str) -> str:
    return _CITATION_NORMALIZE_RE.sub("", (s or "").lower())


def check_grounding(letter_text: str, statutes: List[Dict[str, str]]) -> Dict[str, Any]:
    """Return a small grounding report.

    document_grounded = at least 1 retrieved citation appears (loosely) in the letter.
    matched_citations  = list of citation strings that appeared.
    """
    if not letter_text or not statutes:
        return {"document_grounded": False, "matched_citations": [], "unmatched_count": 0}

    norm_letter = _normalize(letter_text)
    matched: List[str] = []
    for s in statutes:
        cit = s.get("citation", "")
        if not cit:
            continue
        # Match on a meaningful chunk (e.g. "Civil Code 1941" or "§235-b")
        cit_norm = _normalize(cit)
        # Try the full thing first
        if cit_norm and cit_norm in norm_letter:
            matched.append(cit)
            continue
        # Try substrings — split by '(' or 'and' or ';'
        for chunk in re.split(r"[\(\);]| and ", cit):
            ch = _normalize(chunk)
            if len(ch) >= 6 and ch in norm_letter:
                matched.append(cit)
                break

    return {
        "document_grounded": len(matched) > 0,
        "matched_citations": list(dict.fromkeys(matched)),  # de-dup, preserve order
        "unmatched_count": max(0, len(statutes) - len(matched)),
    }
