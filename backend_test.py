"""
MyKaren Backend Test Suite
Focus: User Profile, Document Vault, Letter Generation w/ personal info + doc context.
"""
import os
import sys
import time
import uuid
import base64
import json
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://0760a08d-896c-4b1f-a1d9-5fda184ff33e.preview.emergentagent.com")
API = f"{BASE_URL}/api"

results = []

def log(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    print(f"[{status}] {name}: {detail}")
    results.append({"name": name, "ok": ok, "detail": detail})


def register(email, password, full_name):
    r = requests.post(f"{API}/auth/register", json={
        "email": email, "password": password, "full_name": full_name
    }, timeout=30)
    return r


def login_json(email, password):
    r = requests.post(f"{API}/auth/login-json", json={"email": email, "password": password}, timeout=30)
    return r


def auth_headers(token):
    return {"Authorization": f"Bearer {token}"}


def main():
    # ==== USER A ==============================================================
    user_a_email = f"jane.doe.{uuid.uuid4().hex[:8]}@mykaren-test.com"
    user_a_password = "TestPassword123!"
    r = register(user_a_email, user_a_password, "Jane Doe")
    if r.status_code != 200:
        log("Register User A", False, f"{r.status_code} {r.text[:300]}")
        return
    log("Register User A", True, f"email={user_a_email}")
    token_a = r.json()["access_token"]

    # Verify login-json works
    r2 = login_json(user_a_email, user_a_password)
    if r2.status_code == 200 and "access_token" in r2.json():
        log("login-json works", True)
        token_a = r2.json()["access_token"]
    else:
        log("login-json works", False, f"{r2.status_code} {r2.text[:200]}")

    # ============================================================================
    # 1) USER PROFILE
    # ============================================================================
    print("\n=== USER PROFILE ===")
    r = requests.get(f"{API}/users/profile", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        body = r.json()
        ok = "personal_info" in body and isinstance(body["personal_info"], dict)
        log("GET /users/profile returns personal_info dict", ok, f"keys={list(body.keys())}")
    else:
        log("GET /users/profile", False, f"{r.status_code} {r.text[:300]}")

    profile_payload = {
        "full_name": "Jane Doe",
        "phone": "+44 7700 900123",
        "address_line_1": "10 Downing St",
        "city": "London",
        "state": "Greater London",
        "postcode": "SW1A 2AA",
        "country": "United Kingdom",
    }
    r = requests.put(f"{API}/users/profile", json=profile_payload, headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        body = r.json()
        pi = body.get("personal_info", {})
        ok_top = body.get("full_name") == "Jane Doe"
        ok_pi = pi.get("city") == "London" and pi.get("postcode") == "SW1A 2AA" and pi.get("phone") == "+44 7700 900123"
        log("PUT /users/profile updates personal_info & top-level full_name", ok_top and ok_pi,
            f"full_name={body.get('full_name')}, city={pi.get('city')}, postcode={pi.get('postcode')}")
    else:
        log("PUT /users/profile", False, f"{r.status_code} {r.text[:300]}")

    # GET again - persistence
    r = requests.get(f"{API}/users/profile", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        body = r.json()
        pi = body.get("personal_info", {})
        ok = pi.get("city") == "London" and pi.get("address_line_1") == "10 Downing St" and body.get("full_name") == "Jane Doe"
        log("Profile persisted on subsequent GET", ok, f"pi={pi}")
    else:
        log("Profile persistence GET", False, str(r.status_code))

    # Partial update only city
    r = requests.put(f"{API}/users/profile", json={"city": "Manchester"}, headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        pi = r.json().get("personal_info", {})
        ok = (pi.get("city") == "Manchester"
              and pi.get("postcode") == "SW1A 2AA"
              and pi.get("phone") == "+44 7700 900123"
              and pi.get("address_line_1") == "10 Downing St")
        log("Partial PUT preserves other fields", ok, f"pi={pi}")
    else:
        log("Partial PUT /users/profile", False, str(r.status_code))

    # Reset back to London for letter generation
    requests.put(f"{API}/users/profile", json=profile_payload, headers=auth_headers(token_a), timeout=20)

    # Auth check
    r = requests.get(f"{API}/users/profile", timeout=20)
    log("GET /users/profile without token => 401", r.status_code == 401, f"got {r.status_code}")

    # ============================================================================
    # 2) DOCUMENT VAULT
    # ============================================================================
    print("\n=== DOCUMENT VAULT ===")
    r = requests.get(f"{API}/vault/documents", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        ok = isinstance(r.json(), list) and len(r.json()) == 0
        log("GET /vault/documents (empty)", ok, f"count={len(r.json())}")
    else:
        log("GET /vault/documents (empty)", False, f"{r.status_code} {r.text[:200]}")

    save_payload = {
        "name": "Test Lease 2024",
        "document_type": "lease_agreement",
        "original_filename": "test.pdf",
        "file_type": "pdf",
        "summary": "Sample lease summary",
        "extracted_text": "This is the lease text body",
        "key_clauses": ["Rent 1200/mo", "Deposit 2400"],
        "parties": ["Acme Properties Ltd", "John Tenant"],
        "important_dates": ["Start: 1 Jan 2024", "End: 31 Dec 2024"],
        "financial_figures": ["Rent: $1200", "Deposit: $2400"],
    }
    r = requests.post(f"{API}/vault/save", json=save_payload, headers=auth_headers(token_a), timeout=20)
    doc_id = None
    if r.status_code == 200:
        body = r.json()
        doc_id = body.get("id")
        ok = (doc_id and body.get("name") == "Test Lease 2024"
              and body.get("key_clauses") == save_payload["key_clauses"]
              and body.get("parties") == save_payload["parties"])
        log("POST /vault/save creates doc", ok, f"id={doc_id}")
    else:
        log("POST /vault/save", False, f"{r.status_code} {r.text[:300]}")
        return

    r = requests.get(f"{API}/vault/documents", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        arr = r.json()
        ok = len(arr) == 1 and arr[0]["id"] == doc_id and arr[0]["name"] == "Test Lease 2024"
        log("GET /vault/documents (after save)", ok, f"count={len(arr)}")
    else:
        log("GET /vault/documents (after save)", False, str(r.status_code))

    r = requests.get(f"{API}/vault/documents/{doc_id}", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        b = r.json()
        ok = b.get("id") == doc_id and b.get("name") == "Test Lease 2024" and b.get("summary") == "Sample lease summary"
        log("GET /vault/documents/{id}", ok)
    else:
        log("GET /vault/documents/{id}", False, str(r.status_code))

    r = requests.patch(f"{API}/vault/documents/{doc_id}", json={"name": "Renamed Lease"},
                       headers=auth_headers(token_a), timeout=20)
    log("PATCH rename doc", r.status_code == 200, f"{r.status_code}")

    r = requests.get(f"{API}/vault/documents/{doc_id}", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        ok = r.json().get("name") == "Renamed Lease"
        log("Rename persisted", ok, f"name={r.json().get('name')}")
    else:
        log("GET after rename", False, str(r.status_code))

    # No-token tests
    r = requests.get(f"{API}/vault/documents", timeout=20)
    log("GET /vault/documents no token => 401", r.status_code == 401, f"got {r.status_code}")
    r = requests.post(f"{API}/vault/save", json=save_payload, timeout=20)
    log("POST /vault/save no token => 401", r.status_code == 401, f"got {r.status_code}")

    # ===== USER B for ownership isolation =====
    user_b_email = f"bob.{uuid.uuid4().hex[:8]}@mykaren-test.com"
    user_b_password = "TestPassword123!"
    rb = register(user_b_email, user_b_password, "Bob Tester")
    if rb.status_code != 200:
        log("Register User B", False, f"{rb.status_code} {rb.text[:200]}")
    else:
        log("Register User B", True)
        token_b = rb.json()["access_token"]

        r = requests.get(f"{API}/vault/documents/{doc_id}", headers=auth_headers(token_b), timeout=20)
        log("User B GET other's doc => 404", r.status_code == 404, f"got {r.status_code}")

        r = requests.patch(f"{API}/vault/documents/{doc_id}", json={"name": "Hijack"},
                           headers=auth_headers(token_b), timeout=20)
        log("User B PATCH other's doc => 404", r.status_code == 404, f"got {r.status_code}")

        r = requests.delete(f"{API}/vault/documents/{doc_id}", headers=auth_headers(token_b), timeout=20)
        log("User B DELETE other's doc => 404", r.status_code == 404, f"got {r.status_code}")

    # Delete by owner
    r = requests.delete(f"{API}/vault/documents/{doc_id}", headers=auth_headers(token_a), timeout=20)
    log("Owner DELETE doc", r.status_code == 200, str(r.status_code))
    r = requests.get(f"{API}/vault/documents/{doc_id}", headers=auth_headers(token_a), timeout=20)
    log("GET deleted doc => 404", r.status_code == 404, f"got {r.status_code}")

    # ============================================================================
    # 3) VAULT ANALYZE - sanity test (4xx, not 500)
    # ============================================================================
    print("\n=== VAULT ANALYZE ===")
    fake_pdf = base64.b64encode(b"This is not a real PDF, just plain text masquerading.").decode()
    r = requests.post(f"{API}/vault/analyze",
                      json={"file_base64": fake_pdf, "file_type": "pdf",
                            "original_filename": "fake.pdf", "document_type": "other"},
                      headers=auth_headers(token_a), timeout=60)
    ok = 400 <= r.status_code < 500
    log("POST /vault/analyze invalid pdf => 4xx", ok, f"status={r.status_code} body={r.text[:200]}")

    r = requests.post(f"{API}/vault/analyze",
                      json={"file_base64": fake_pdf, "file_type": "pdf"}, timeout=20)
    log("POST /vault/analyze no token => 401", r.status_code == 401, f"got {r.status_code}")

    # ============================================================================
    # 4) LETTER GENERATION (with personal info + document_context)
    # ============================================================================
    print("\n=== LETTER GENERATION ===")
    # Ensure credits — current_user has 1 free credit. Add 5 more for safety.
    r = requests.post(f"{API}/credits/add", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        log("POST /credits/add", True, f"credits={r.json().get('letter_credits')}")
    else:
        log("POST /credits/add", False, f"{r.status_code}")

    letter_body = {
        "category": "flight",
        "form_data": {
            "airline": "British Airways",
            "flight_number": "BA123",
            "departure_date": "2024-05-15",
            "issue": "Cancelled 4 hours before takeoff",
            "document_context": (
                "--- DOCUMENT 1: Booking Confirmation ---\n"
                "Key Clauses:\n"
                "  1. Refund within 14 days\n"
                "  2. EU261 applies\n"
                "Parties: BA, Passenger\n"
                "Important Dates: 15 May 2024\n"
                "Excerpt: Booking ref ABC123 ..."
            ),
        },
    }
    r = requests.post(f"{API}/letters/generate", json=letter_body, headers=auth_headers(token_a), timeout=120)
    letter_id = None
    if r.status_code == 200:
        body = r.json()
        letter_text = body.get("letter_text", "")
        letter_id = body.get("id")
        non_empty = isinstance(letter_text, str) and len(letter_text) > 100
        log("POST /letters/generate => 200, non-empty letter_text", non_empty, f"len={len(letter_text)}")

        # Personal info appearance
        lower = letter_text.lower()
        pi_hits = []
        for needle in ["jane doe", "london", "sw1a 2aa", "10 downing st"]:
            if needle in lower:
                pi_hits.append(needle)
        log("Letter references personal info (name/city/postcode/address)",
            len(pi_hits) >= 2, f"matched={pi_hits}")

        # Document context appearance
        doc_hits = []
        for needle in ["eu261", "ec 261", "ec261", "abc123", "booking ref", "refund within 14 days", "14 days"]:
            if needle in lower:
                doc_hits.append(needle)
        log("Letter references document_context (clauses/EU261/booking)",
            len(doc_hits) >= 1, f"matched={doc_hits}")
    else:
        log("POST /letters/generate", False, f"{r.status_code} {r.text[:300]}")

    # History
    r = requests.get(f"{API}/letters/history", headers=auth_headers(token_a), timeout=20)
    if r.status_code == 200:
        arr = r.json()
        ok = isinstance(arr, list) and len(arr) >= 1 and (letter_id is None or any(l["id"] == letter_id for l in arr))
        log("GET /letters/history contains new letter", ok, f"count={len(arr)}")
    else:
        log("GET /letters/history", False, str(r.status_code))

    if letter_id:
        r = requests.get(f"{API}/letters/{letter_id}", headers=auth_headers(token_a), timeout=20)
        log("GET /letters/{id}", r.status_code == 200, str(r.status_code))

    # SUMMARY
    print("\n" + "=" * 70)
    passed = sum(1 for x in results if x["ok"])
    failed = sum(1 for x in results if not x["ok"])
    print(f"TOTAL: {passed} passed, {failed} failed")
    if failed:
        print("\nFailed:")
        for x in results:
            if not x["ok"]:
                print(f"  - {x['name']}: {x['detail']}")
    return failed == 0


if __name__ == "__main__":
    ok = main()
    sys.exit(0 if ok else 1)
