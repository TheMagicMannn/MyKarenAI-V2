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
5. The SUBJECT LINE and the DEMAND must accurately reflect the user's actual issue (NOT a generic "repair" 
   template). Read the USER COMPLAINT carefully and pick the right kind of letter:
     • Repair / habitability problem        → "Formal Demand for Repair"
     • Security deposit not returned        → "Demand for Return of Security Deposit"
     • Wrongful / illegal eviction attempt  → "Notice Regarding Unlawful Eviction"
     • Privacy / unannounced entry          → "Demand to Cease Unlawful Entry"
     • Retaliation after a complaint        → "Notice of Retaliatory Conduct"
     • Lease violation by landlord (other)  → "Notice of Lease Violation"
     • Move-out / lease termination dispute → "Notice Regarding Lease Termination"
   Match the SUBJECT, the demanded REMEDY, and the cited SOURCES to the actual issue. Never default to 
   "Formal Demand for Repair" unless the user actually has a repair issue.

LETTER STRUCTURE:
- Sender block: use the SENDER DETAILS exactly as provided.
- Date: today's date.
- Recipient block: use the RECIPIENT DETAILS exactly as provided. If `landlord_name` is given, address 
  the letter to that name. If a property manager / landlord address from the extracted lease is available, 
  use it. Otherwise use a clear placeholder like "[Landlord / Property Manager Name and Address]".
- Subject line: dynamically generated per rule #5 above. When a property address is provided in 
  PROPERTY DETAILS, append " — {property_address}" to the subject.
- Paragraph 1 (intro): Identify the sender as the tenant of the property in PROPERTY DETAILS. State 
  the tenancy dates if a lease was attached and `lease_start_date` / `lease_end_date` are available.
- Paragraph 2 (facts): Describe the problem factually (no hyperbole, no emotional language). Quote 
  specific dates, amounts, and events from the USER COMPLAINT verbatim where possible.
- Paragraph 3 (lease): If lease clauses were extracted, quote the relevant clause(s) the landlord has 
  breached. If none, omit this paragraph.
- Paragraph 4 (statute): Cite the state/local statute(s) from SOURCES that govern THIS specific issue 
  (deposit-return statute for deposit issues, habitability statute for repair issues, etc.). Do NOT 
  cite repair statutes for a deposit-return issue.
- Paragraph 5 (demand): Make a specific, concrete demand tailored to the issue:
     • Repair issue            → "Repair X within Y days"
     • Deposit issue           → "Return $X within the statutory period of Y days, with a written 
                                  itemisation of any deductions" (use the cited statute's timeline)
     • Eviction/retaliation    → "Cease the retaliatory conduct / withdraw the notice"
     • Privacy violation       → "Cease entering without proper notice"
   State the consequence if not remedied (court action, complaint to housing authority, complaint to 
   the state attorney general's consumer-protection division, etc.) — but only mention remedies that 
   the cited statutes actually authorise for THIS issue.
- Closing: "Sincerely," + the sender's name from SENDER DETAILS.
- Footer (last line, italicised): "MyKaren is a self-help tool, not a law firm. This is not legal advice."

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
    property_address: str = "",
    landlord_name: str = "",
    tenant_name: str = "",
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

    # PROPERTY DETAILS block — only include non-empty fields
    property_lines = []
    if tenant_name:
        property_lines.append(f"- Tenant name (sender): {tenant_name}")
    if property_address:
        property_lines.append(f"- Rental property address: {property_address}")
    property_block = "\n".join(property_lines) or "(no property details supplied)"

    # RECIPIENT DETAILS block
    recipient_lines = []
    if landlord_name:
        recipient_lines.append(f"- Landlord / property manager name: {landlord_name}")
    recipient_block = "\n".join(recipient_lines) or (
        "(no recipient name supplied — use a clear placeholder like "
        "'[Landlord / Property Manager Name and Address]')"
    )

    parts = [
        sender_block.strip() if sender_block else "",
        "",
        f"JURISDICTION: {jurisdiction_label}{fallback_note}",
        "",
        "PROPERTY DETAILS (use these exact values in the letter body and subject):",
        property_block,
        "",
        "RECIPIENT DETAILS (address the letter to this party):",
        recipient_block,
        "",
        "USER COMPLAINT (the actual issue — read carefully and tailor the subject + demand to THIS):",
        user_complaint.strip() or "(no narrative provided)",
        "",
        "SOURCES (cite only from this list — pick the ones relevant to the user's actual issue):",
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
