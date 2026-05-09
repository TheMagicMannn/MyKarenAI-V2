#!/usr/bin/env python3
"""
RAG Pipeline Test Suite - Continued (after adding credits)
"""
import requests
import json

BASE_URL = "http://localhost:8001/api"

# Use the test user from previous run
test_user_email = "rag-test-8b29261e@test.com"
test_user_password = "Password123!"

results = []

def log_result(test_id: str, status: str, message: str, details=None):
    results.append({"test_id": test_id, "status": status, "message": message})
    status_icon = "✓" if status == "PASS" else "✗" if status == "FAIL" else "⊘"
    print(f"{status_icon} {test_id}: {message}")
    if details and status == "FAIL":
        print(f"   Details: {json.dumps(details, indent=2)[:500]}")

# Login
resp = requests.post(f"{BASE_URL}/auth/login-json", json={
    "email": test_user_email,
    "password": test_user_password
})
if resp.status_code != 200:
    print(f"❌ Login failed: {resp.status_code}")
    exit(1)

access_token = resp.json()["access_token"]
headers = {"Authorization": f"Bearer {access_token}"}
print(f"✓ Logged in as {test_user_email}")

# Add credits
resp = requests.post(f"{BASE_URL}/credits/add", headers=headers)
if resp.status_code == 200:
    credits = resp.json().get("letter_credits", 0)
    print(f"✓ Added credits. Total: {credits}")
else:
    print(f"❌ Failed to add credits: {resp.status_code}")

profile_endpoint = f"{BASE_URL}/users/profile"

# ─── TEST 3: West Virginia (fallback) ─────────────────────────────────────────
print("\n=== TEST 3: Default Fallback — West Virginia ===")

resp = requests.put(profile_endpoint, headers=headers, json={
    "state": "West Virginia",
    "country": "United States"
})
if resp.status_code == 200:
    log_result("3.0", "PASS", "Updated state to West Virginia")

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "landlord",
    "form_data": {
        "tenant_name": "Jane Tenant",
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
    
    if letter.get("used_rag_pipeline") == True:
        log_result("3.1", "PASS", "used_rag_pipeline === true")
    else:
        log_result("3.1", "FAIL", "used_rag_pipeline !== true", letter.get("used_rag_pipeline"))
    
    jl = letter.get("jurisdiction_label", "")
    if "United States" in jl:
        log_result("3.2", "PASS", f"jurisdiction_label = {jl}")
    else:
        log_result("3.2", "FAIL", f"jurisdiction_label missing 'United States': {jl}")
    
    citations = letter.get("legal_citations", [])
    if len(citations) > 0:
        log_result("3.3", "PASS", f"legal_citations has {len(citations)} us-default items")
        # Check for us-default items
        has_default = any("Implied Warranty" in c.get("citation", "") or "Fair Housing" in c.get("citation", "") 
                         for c in citations)
        if has_default:
            log_result("3.3b", "PASS", "Citations include us-default items (Implied Warranty/Fair Housing)")
        else:
            log_result("3.3b", "FAIL", "No us-default items found", citations)
    else:
        log_result("3.3", "FAIL", "legal_citations is empty for fallback", letter)
    
    letter_text = letter.get("letter_text", "").lower()
    if any(kw in letter_text for kw in ["attorney", "housing counsellor", "local", "verify", "state-specific"]):
        log_result("3.4", "PASS", "Letter contains fallback advisory language")
    else:
        log_result("3.4", "FAIL", "Letter missing fallback advisory", letter_text[:500])


# ─── TEST 4: UK path ──────────────────────────────────────────────────────────
print("\n=== TEST 4: UK Path ===")

resp = requests.put(profile_endpoint, headers=headers, json={
    "state": "",
    "country": "United Kingdom",
    "city": "London",
    "postcode": "SW1A 1AA"
})
if resp.status_code == 200:
    log_result("4.0", "PASS", "Updated country to United Kingdom")

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "landlord",
    "form_data": {
        "tenant_name": "Jane Tenant",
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
    
    jl = letter.get("jurisdiction_label", "")
    if "United Kingdom" in jl:
        log_result("4.1", "PASS", f"jurisdiction_label = {jl}")
    else:
        log_result("4.1", "FAIL", f"jurisdiction_label should be UK: {jl}")
    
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
    
    letter_text = letter.get("letter_text", "").lower()
    if any(kw in letter_text for kw in ["landlord and tenant act", "1985", "section 11", "s.11", "hhsrs", "homes"]):
        log_result("4.3", "PASS", "Letter text references UK law")
    else:
        log_result("4.3", "FAIL", "Letter text does not mention UK law", letter_text[:500])


# ─── TEST 5: Non-landlord category (flight) ───────────────────────────────────
print("\n=== TEST 5: Non-landlord Category (flight) — No RAG ===")

resp = requests.put(profile_endpoint, headers=headers, json={
    "state": "California",
    "country": "United States"
})

resp = requests.post(f"{BASE_URL}/letters/generate", headers=headers, json={
    "category": "flight",
    "form_data": {
        "passenger_name": "Jane Tenant",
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
    
    if letter.get("used_rag_pipeline") == False:
        log_result("5.1", "PASS", "used_rag_pipeline === false")
    else:
        log_result("5.1", "FAIL", "used_rag_pipeline should be false", letter.get("used_rag_pipeline"))
    
    citations = letter.get("legal_citations", [])
    if len(citations) == 0:
        log_result("5.2", "PASS", "legal_citations is empty []")
    else:
        log_result("5.2", "FAIL", f"legal_citations should be empty but has {len(citations)} items", citations)
    
    if letter.get("document_grounded") == False:
        log_result("5.3", "PASS", "document_grounded === false")
    else:
        log_result("5.3", "FAIL", "document_grounded should be false", letter.get("document_grounded"))
    
    if len(letter.get("letter_text", "")) > 100:
        log_result("5.4", "PASS", f"letter_text length = {len(letter['letter_text'])} chars (legacy path works)")
    else:
        log_result("5.4", "FAIL", "letter_text too short for flight letter", letter.get("letter_text"))


# ─── SUMMARY ──────────────────────────────────────────────────────────────────
print("\n" + "="*70)
print("CONTINUED TEST SUMMARY")
print("="*70)

pass_count = sum(1 for r in results if r["status"] == "PASS")
fail_count = sum(1 for r in results if r["status"] == "FAIL")

print(f"\nTotal: {len(results)} tests")
print(f"✓ PASS: {pass_count}")
print(f"✗ FAIL: {fail_count}")

if fail_count > 0:
    print("\n❌ FAILED TESTS:")
    for r in results:
        if r["status"] == "FAIL":
            print(f"  - {r['test_id']}: {r['message']}")

exit(0 if fail_count == 0 else 1)
