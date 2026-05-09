"""Legal corpus retriever — small, deterministic, pre-curated.

Abstracts the future swap to MongoDB Atlas Vector Search or Pinecone.
For MVP: in-memory keyword scoring over a JSON corpus.
"""
from __future__ import annotations
import json
from pathlib import Path
from typing import List, Dict, Any, Optional
from functools import lru_cache

_CORPUS_DIR = Path(__file__).parent.parent / "legal_corpus"


@lru_cache(maxsize=8)
def _load(category: str) -> Dict[str, Any]:
    fp = _CORPUS_DIR / f"{category}.json"
    if not fp.exists():
        return {"items": []}
    with open(fp, "r", encoding="utf-8") as f:
        return json.load(f)


def _normalize_jurisdiction(country: str, state: str) -> str:
    """Map (country, state) → corpus jurisdiction tag."""
    c = (country or "").strip().lower()
    s = (state or "").strip()

    if c in {"united states", "usa", "us", "u.s.", "u.s.a.", "u.s.a", "america"}:
        # Try a 2-letter state abbreviation first
        STATE_ABBR = {
            "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR",
            "california": "CA", "colorado": "CO", "connecticut": "CT", "delaware": "DE",
            "district of columbia": "DC", "washington dc": "DC",
            "florida": "FL", "georgia": "GA", "hawaii": "HI", "idaho": "ID",
            "illinois": "IL", "indiana": "IN", "iowa": "IA", "kansas": "KS",
            "kentucky": "KY", "louisiana": "LA", "maine": "ME", "maryland": "MD",
            "massachusetts": "MA", "michigan": "MI", "minnesota": "MN",
            "mississippi": "MS", "missouri": "MO", "montana": "MT", "nebraska": "NE",
            "nevada": "NV", "new hampshire": "NH", "new jersey": "NJ",
            "new mexico": "NM", "new york": "NY", "north carolina": "NC",
            "north dakota": "ND", "ohio": "OH", "oklahoma": "OK", "oregon": "OR",
            "pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC",
            "south dakota": "SD", "tennessee": "TN", "texas": "TX", "utah": "UT",
            "vermont": "VT", "virginia": "VA", "washington": "WA",
            "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
        }
        s_low = s.lower()
        if len(s) == 2 and s.isalpha():
            return f"us-{s.upper()}"
        if s_low in STATE_ABBR:
            return f"us-{STATE_ABBR[s_low]}"
        return "us-default"

    if c in {"united kingdom", "uk", "u.k.", "england", "scotland", "wales",
             "northern ireland", "great britain", "britain"}:
        return "uk"
    if c in {"ireland", "republic of ireland", "ie"}:
        return "ie"
    if c in {"canada", "ca"}:
        return "canada"
    if c in {"australia", "au"}:
        return "australia"
    return "unknown"


def _score(item: Dict[str, Any], query: str) -> int:
    q = (query or "").lower()
    if not q:
        return 1  # neutral baseline so all items remain candidates
    score = 0
    for kw in item.get("keywords", []):
        if kw.lower() in q:
            score += 3
    if item.get("topic", "").lower() in q:
        score += 2
    return score


def retrieve_statutes(
    category: str,
    country: str,
    state: str,
    complaint_text: str = "",
    top_k: int = 8,
) -> Dict[str, Any]:
    """Return relevant pre-curated statutes for a given category & jurisdiction.

    Returns:
        {
            "jurisdiction": "us-CA",
            "jurisdiction_label": "California, United States",
            "items": [{citation, text, topic}, ...],
            "is_default_fallback": False,
        }
    """
    corpus = _load(category)
    juris = _normalize_jurisdiction(country, state)
    all_items = corpus.get("items", [])
    is_default_fallback = False

    # Primary match
    primary = [i for i in all_items if i.get("jurisdiction") == juris]

    # Fallback for unmapped US states → us-default
    if not primary and juris.startswith("us-"):
        primary = [i for i in all_items if i.get("jurisdiction") == "us-default"]
        is_default_fallback = juris != "us-default"

    # If still empty (non-US country we don't cover), fall through to us-default
    if not primary:
        primary = [i for i in all_items if i.get("jurisdiction") == "us-default"]
        is_default_fallback = True

    # Always include US federal items if user is in US (doesn't duplicate state items)
    if juris.startswith("us-") and juris != "us-default":
        federal = [i for i in all_items
                   if i.get("jurisdiction") == "us-default"
                   and i.get("topic", "").startswith("federal_")]
        primary = primary + federal

    # Score by complaint relevance
    scored = sorted(
        primary,
        key=lambda i: _score(i, complaint_text),
        reverse=True,
    )

    items = [
        {
            "citation": s.get("citation", ""),
            "text": s.get("text", ""),
            "topic": s.get("topic", ""),
        }
        for s in scored[:top_k]
    ]

    label = juris
    if juris.startswith("us-") and juris != "us-default":
        label = f"{state}, United States".strip(", ")
    elif juris == "us-default":
        label = "United States (state-specific statutes not on file)"
    elif juris == "uk":
        label = "United Kingdom"

    return {
        "jurisdiction": juris,
        "jurisdiction_label": label,
        "items": items,
        "is_default_fallback": is_default_fallback,
    }
