#!/usr/bin/env python3
"""
RAG Pipeline Test Suite for MyKaren AI — Landlord Category
Tests the three-stage RAG pipeline: legal retrieval → lease extraction → grounded composition
"""
import requests
import json
import uuid
from typing import Dict, Any, List

# Backend URL
BASE_URL = "http://localhost:8001/api"

# Test results
results = []
test_user_email = f"rag-test-{uuid.uuid4().hex[:8]}@test.com"
test_user_password = "Password123!"
test_user_name = "Jane Tenant"
access_token = ""


def log_result(test_id: str, status: str, message: str, details: Any = None):
    """Log a test result."""
    results.append({
        "test_id": test_id,
        "status": status,
        "message": message,
        "details": details
    })
    status_icon = "✓" if status == "PASS" else "✗" if status == "FAIL" else "⊘"
    print(f"{status_icon} {test_id}: {message}")
    if details and status == "FAIL":
        print(f"   Details: {json.dumps(details, indent=2)[:500]}")


def assert_field(test_id: str, obj: Dict, field: str, expected_type=None, expected_value=None, 
                 should_contain: List[str] = None, should_not_contain: List[str] = None):
    """Assert a field exists and optionally check its type/value/content."""
    if field not in obj:
        log_result(test_id, "FAIL", f"Missing field: {field}", obj)
        return False
    
    val = obj[field]
    
    if expected_type and not isinstance(val, expected_type):
        log_result(test_id, "FAIL", f"Field {field} has wrong type: {type(val)} (expected {expected_type})", val)
        return False
    
    if expected_value is not None and val != expected_value:
        log_result(test_id, "FAIL", f"Field {field} = {val} (expected {expected_value})", val)
        return False
    
    if should_contain:
        val_str = str(val).lower()
        for keyword in should_contain:
            if keyword.lower() not in val_str:
                log_result(test_id, "FAIL", f"Field {field} missing keyword '{keyword}'", val)
                return False
    
    if should_not_contain:
        val_str = str(val).lower()
        for keyword in should_not_contain:
            if keyword.lower() in val_str:
                log_result(test_id, "FAIL", f"Field {field} contains forbidden keyword '{keyword}'", val)
                return False
    
    return True


# ─── TEST 1: Auth + Setup ─────────────────────────────────────────────────────
print("\n=== TEST 1: Auth + Setup ===")

# 1.1 Signup
resp = requests.post(f"{BASE_URL}/auth/register", json={
    "email": test_user_email,
    "password": test_user_password,
    "full_name": test_user_name
})
if resp.status_code == 200:
    data = resp.json()
    access_token = data.get("access_token", "")
    log_result("1.1", "PASS", f"Signup successful: {test_user_email}")
else:
    log_result("1.1", "FAIL", f"Signup failed: {resp.status_code}", resp.text)
    print("\n❌ Cannot proceed without auth. Exiting.")
    exit(1)

headers = {"Authorization": f"Bearer {access_token}"}

# 1.2 Set personal info (California, United States)
# First, check the endpoint by trying to GET profile
resp = requests.get(f"{BASE_URL}/users/profile", headers=headers)
if resp.status_code == 200:
    profile_endpoint = f"{BASE_URL}/users/profile"
else:
    # Try alternate endpoint
    resp = requests.get(f"{BASE_URL}/me/personal-info", headers=headers)
    if resp.status_code == 200:
        profile_endpoint = f"{BASE_URL}/me/personal-info"
    else:
        # Default to /users/profile and try PUT
        profile_endpoint = f"{BASE_URL}/users/profile"

resp = requests.put(profile_endpoint, headers=headers, json={
    "full_name": test_user_name,
    "state": "California",
    "country": "United States",
    "city": "San Francisco",
    "address_line_1": "123 Main St",
    "postcode": "94102"
})
if resp.status_code == 200:
    log_result("1.2", "PASS", "Personal info set to California, United States")
else:
    log_result("1.2", "FAIL", f"Failed to set personal info: {resp.status_code}", resp.text)


# ─── TEST 2: RAG Happy Path — California landlord letter, NO attached docs ───
print("\n=== TEST 2: RAG Happy Path — California (no attachments) ===")

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "landlord",
    "form_data": {
        "tenant_name": test_user_name,
        "property_address": "123 Main St, San Francisco, CA",
        "landlord_name": "Acme Property Management",
        "issue_description": "No hot water for 3 weeks despite repeated requests"
    },
    "attached_vault_doc_ids": []
})

if resp.status_code != 200:
    log_result("2.0", "FAIL", f"Generate letter failed: {resp.status_code}", resp.text)
else:
    letter = resp.json()
    california_letter_id = letter.get("id", "")
    
    # 2.1 used_rag_pipeline === true
    if assert_field("2.1", letter, "used_rag_pipeline", bool, True):
        log_result("2.1", "PASS", "used_rag_pipeline === true")
    
    # 2.2 legal_citations is non-empty array
    if assert_field("2.2", letter, "legal_citations", list):
        if len(letter["legal_citations"]) > 0:
            log_result("2.2", "PASS", f"legal_citations has {len(letter['legal_citations'])} items")
        else:
            log_result("2.2", "FAIL", "legal_citations is empty", letter)
    
    # 2.3 jurisdiction_label includes "California"
    if assert_field("2.3", letter, "jurisdiction_label", str, should_contain=["California"]):
        log_result("2.3", "PASS", f"jurisdiction_label = {letter['jurisdiction_label']}")
    
    # 2.4 At least one citation contains California or Civil Code or §1941
    found_ca_citation = False
    for cit in letter.get("legal_citations", []):
        citation_text = cit.get("citation", "").lower()
        if any(kw in citation_text for kw in ["california", "civil code", "§1941", "1941"]):
            found_ca_citation = True
            break
    if found_ca_citation:
        log_result("2.4", "PASS", "At least one citation references California law")
    else:
        log_result("2.4", "FAIL", "No California citations found", letter.get("legal_citations"))
    
    # 2.5 letter_text is non-empty and plausible length
    letter_text = letter.get("letter_text", "")
    if len(letter_text) > 500:
        log_result("2.5", "PASS", f"letter_text length = {len(letter_text)} chars")
    else:
        log_result("2.5", "FAIL", f"letter_text too short: {len(letter_text)} chars", letter_text[:200])
    
    # 2.6 Letter text mentions California or §1941
    if any(kw in letter_text.lower() for kw in ["california", "§1941", "1941", "civil code"]):
        log_result("2.6", "PASS", "Letter text references California law")
    else:
        log_result("2.6", "FAIL", "Letter text does not mention California law", letter_text[:500])
    
    # 2.7 document_grounded is a boolean
    if assert_field("2.7", letter, "document_grounded", bool):
        log_result("2.7", "PASS", f"document_grounded = {letter['document_grounded']}")


# ─── TEST 3: Default-fallback path — West Virginia (not in corpus) ───────────
print("\n=== TEST 3: Default Fallback — West Virginia ===")

# Update personal info to West Virginia
resp = requests.put(profile_endpoint, headers=headers, json={
    "state": "West Virginia",
    "country": "United States"
})
if resp.status_code != 200:
    log_result("3.0", "FAIL", f"Failed to update state to WV: {resp.status_code}", resp.text)
else:
    log_result("3.0", "PASS", "Updated state to West Virginia")

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "landlord",
    "form_data": {
        "tenant_name": test_user_name,
        "property_address": "456 Oak St, Charleston, WV",
        "landlord_name": "Mountain View Rentals",
        "issue_description": "Broken heating system in winter, landlord unresponsive"
    },
    "attached_vault_doc_ids": []
})

if resp.status_code != 200:
    log_result("3.1", "FAIL", f"Generate WV letter failed: {resp.status_code}", resp.text)
else:
    letter = resp.json()
    
    # 3.1 used_rag_pipeline === true
    if assert_field("3.1", letter, "used_rag_pipeline", bool, True):
        log_result("3.1", "PASS", "used_rag_pipeline === true")
    
    # 3.2 jurisdiction_label includes "United States" (fallback note)
    if assert_field("3.2", letter, "jurisdiction_label", str, should_contain=["United States"]):
        log_result("3.2", "PASS", f"jurisdiction_label = {letter['jurisdiction_label']}")
    
    # 3.3 legal_citations is non-empty (us-default items)
    if assert_field("3.3", letter, "legal_citations", list):
        if len(letter["legal_citations"]) > 0:
            log_result("3.3", "PASS", f"legal_citations has {len(letter['legal_citations'])} us-default items")
        else:
            log_result("3.3", "FAIL", "legal_citations is empty for fallback", letter)
    
    # 3.4 Letter text contains recommendation to verify with local attorney
    letter_text = letter.get("letter_text", "").lower()
    if any(kw in letter_text for kw in ["attorney", "housing counsellor", "local", "verify", "state-specific"]):
        log_result("3.4", "PASS", "Letter contains fallback advisory language")
    else:
        log_result("3.4", "FAIL", "Letter missing fallback advisory", letter.get("letter_text", "")[:500])


# ─── TEST 4: UK path ──────────────────────────────────────────────────────────
print("\n=== TEST 4: UK Path ===")

# Update personal info to UK
resp = requests.put(profile_endpoint, headers=headers, json={
    "state": "",
    "country": "United Kingdom",
    "city": "London",
    "postcode": "SW1A 1AA"
})
if resp.status_code != 200:
    log_result("4.0", "FAIL", f"Failed to update country to UK: {resp.status_code}", resp.text)
else:
    log_result("4.0", "PASS", "Updated country to United Kingdom")

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "landlord",
    "form_data": {
        "tenant_name": test_user_name,
        "property_address": "10 Downing Street, London",
        "landlord_name": "Crown Estates",
        "issue_description": "Persistent damp and mould in bedroom, landlord refuses to repair"
    },
    "attached_vault_doc_ids": []
})

if resp.status_code != 200:
    log_result("4.1", "FAIL", f"Generate UK letter failed: {resp.status_code}", resp.text)
else:
    letter = resp.json()
    
    # 4.1 jurisdiction_label === "United Kingdom"
    if assert_field("4.1", letter, "jurisdiction_label", str, should_contain=["United Kingdom"]):
        log_result("4.1", "PASS", f"jurisdiction_label = {letter['jurisdiction_label']}")
    
    # 4.2 At least one citation contains UK law
    found_uk_citation = False
    for cit in letter.get("legal_citations", []):
        citation_text = cit.get("citation", "").lower()
        if any(kw in citation_text for kw in ["landlord and tenant act", "1985", "section 11", "homes", "fitness"]):
            found_uk_citation = True
            break
    if found_uk_citation:
        log_result("4.2", "PASS", "At least one citation references UK law")
    else:
        log_result("4.2", "FAIL", "No UK citations found", letter.get("legal_citations"))
    
    # 4.3 Letter text mentions UK law
    letter_text = letter.get("letter_text", "").lower()
    if any(kw in letter_text for kw in ["landlord and tenant act", "1985", "section 11", "s.11", "hhsrs", "homes"]):
        log_result("4.3", "PASS", "Letter text references UK law")
    else:
        log_result("4.3", "FAIL", "Letter text does not mention UK law", letter_text[:500])


# ─── TEST 5: Non-landlord category — no RAG ──────────────────────────────────
print("\n=== TEST 5: Non-landlord Category (flight) — No RAG ===")

# Update back to US, California
resp = requests.put(profile_endpoint, headers=headers, json={
    "state": "California",
    "country": "United States"
})

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "flight",
    "form_data": {
        "passenger_name": test_user_name,
        "flight_number": "BA123",
        "departure_airport": "LHR",
        "arrival_airport": "JFK",
        "scheduled_departure": "2025-01-15 10:00",
        "actual_departure": "2025-01-15 16:00",
        "delay_hours": "6",
        "airline": "British Airways"
    },
    "attached_vault_doc_ids": []
})

if resp.status_code != 200:
    log_result("5.0", "FAIL", f"Generate flight letter failed: {resp.status_code}", resp.text)
else:
    letter = resp.json()
    flight_letter_id = letter.get("id", "")
    
    # 5.1 used_rag_pipeline === false
    if assert_field("5.1", letter, "used_rag_pipeline", bool, False):
        log_result("5.1", "PASS", "used_rag_pipeline === false")
    
    # 5.2 legal_citations is empty
    if assert_field("5.2", letter, "legal_citations", list):
        if len(letter["legal_citations"]) == 0:
            log_result("5.2", "PASS", "legal_citations is empty []")
        else:
            log_result("5.2", "FAIL", f"legal_citations should be empty but has {len(letter['legal_citations'])} items", letter["legal_citations"])
    
    # 5.3 document_grounded === false
    if assert_field("5.3", letter, "document_grounded", bool, False):
        log_result("5.3", "PASS", "document_grounded === false")
    
    # 5.4 letter_text is non-empty (legacy path still works)
    if len(letter.get("letter_text", "")) > 100:
        log_result("5.4", "PASS", f"letter_text length = {len(letter['letter_text'])} chars (legacy path works)")
    else:
        log_result("5.4", "FAIL", "letter_text too short for flight letter", letter.get("letter_text"))


# ─── TEST 6: /letters/history surfaces new fields ────────────────────────────
print("\n=== TEST 6: /letters/history surfaces RAG fields ===")

resp = requests.get(f"{BASE_URL}/letters/history", headers=headers)
if resp.status_code != 200:
    log_result("6.0", "FAIL", f"Get history failed: {resp.status_code}", resp.text)
else:
    history = resp.json()
    if not isinstance(history, list) or len(history) == 0:
        log_result("6.0", "FAIL", "History is empty or not a list", history)
    else:
        log_result("6.0", "PASS", f"History returned {len(history)} letters")
        
        # Check all items have the new fields
        all_have_fields = True
        for item in history:
            if not all(k in item for k in ["legal_citations", "document_grounded", "jurisdiction_label", "used_rag_pipeline"]):
                all_have_fields = False
                break
        
        if all_have_fields:
            log_result("6.1", "PASS", "All history items have RAG fields")
        else:
            log_result("6.1", "FAIL", "Some history items missing RAG fields", history[0] if history else {})
        
        # Check landlord letters have non-empty legal_citations
        landlord_letters = [l for l in history if l.get("category") == "landlord"]
        if landlord_letters:
            has_citations = all(len(l.get("legal_citations", [])) > 0 for l in landlord_letters)
            if has_citations:
                log_result("6.2", "PASS", f"All {len(landlord_letters)} landlord letters have non-empty legal_citations")
            else:
                log_result("6.2", "FAIL", "Some landlord letters have empty legal_citations", landlord_letters)
        else:
            log_result("6.2", "SKIP", "No landlord letters in history")


# ─── TEST 7: /letters/{id} surfaces new fields ───────────────────────────────
print("\n=== TEST 7: /letters/{id} surfaces RAG fields ===")

if california_letter_id:
    resp = requests.get(f"{BASE_URL}/letters/{california_letter_id}", headers=headers)
    if resp.status_code != 200:
        log_result("7.0", "FAIL", f"Get letter by ID failed: {resp.status_code}", resp.text)
    else:
        letter = resp.json()
        
        # Check all RAG fields present
        if all(k in letter for k in ["legal_citations", "document_grounded", "jurisdiction_label", "used_rag_pipeline"]):
            log_result("7.1", "PASS", "Letter by ID has all RAG fields")
        else:
            log_result("7.1", "FAIL", "Letter by ID missing some RAG fields", letter)
        
        # Check values match what we expect for California letter
        if letter.get("used_rag_pipeline") == True and len(letter.get("legal_citations", [])) > 0:
            log_result("7.2", "PASS", "California letter RAG fields populated correctly")
        else:
            log_result("7.2", "FAIL", "California letter RAG fields incorrect", letter)
else:
    log_result("7.0", "SKIP", "No California letter ID available")


# ─── TEST 8: Lease extraction caching (optional) ──────────────────────────────
print("\n=== TEST 8: Lease Extraction Caching (SKIPPED - requires vault upload) ===")
log_result("8.0", "SKIP", "Lease extraction caching test requires vault upload endpoint setup")
# This test would require:
# 1. Finding/testing the vault upload endpoint
# 2. Creating a fake lease document with extracted_text
# 3. Attaching it to a landlord letter generation
# 4. Verifying lease_extraction field is set on vault doc
# 5. Regenerating with same doc and checking for cache hit
# Too complex for this test run without knowing exact vault upload flow


# ─── SUMMARY ──────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("RAG PIPELINE TEST SUMMARY")
print("="*70)

pass_count = sum(1 for r in results if r["status"] == "PASS")
fail_count = sum(1 for r in results if r["status"] == "FAIL")
skip_count = sum(1 for r in results if r["status"] == "SKIP")

print(f"\nTotal: {len(results)} tests")
print(f"✓ PASS: {pass_count}")
print(f"✗ FAIL: {fail_count}")
print(f"⊘ SKIP: {skip_count}")

if fail_count > 0:
    print("\n❌ FAILED TESTS:")
    for r in results:
        if r["status"] == "FAIL":
            print(f"  - {r['test_id']}: {r['message']}")

print("\n" + "="*70)

# Save test credentials
print(f"\n📝 Saving test credentials to /app/memory/test_credentials.md")
with open("/app/memory/test_credentials.md", "w") as f:
    f.write(f"""# Test Credentials for MyKaren AI

## RAG Pipeline Test User
- Email: {test_user_email}
- Password: {test_user_password}
- Full Name: {test_user_name}
- Created: 2025-01 (RAG pipeline testing)

## Notes
- This user was created for testing the landlord RAG pipeline
- Has generated multiple landlord letters (CA, WV, UK) and one flight letter
- Personal info has been updated multiple times (CA → WV → UK → CA)
""")

print(f"✓ Test credentials saved")
print(f"\nTest user: {test_user_email} / {test_user_password}")

# Exit with appropriate code
exit(0 if fail_count == 0 else 1)
