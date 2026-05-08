"""
MyKaren Backend Test Suite — Iteration 4
Tests:
  1. Vault Folders CRUD (preset auto-create + custom + move)
  2. State-aware letter prompts
  3. Auto-save letter to vault folder + attached_vault_doc_ids
"""
import os
import sys
import uuid
import requests

BASE_URL = os.environ.get(
    "EXPO_PUBLIC_BACKEND_URL",
    "https://consumer-advocate-1.preview.emergentagent.com",
)
API = f"{BASE_URL}/api"

results = []


def log(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    print(f"[{status}] {name}: {detail}")
    results.append({"name": name, "ok": ok, "detail": detail})


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def login_or_register():
    """Register a fresh user every run so preset folders are guaranteed clean."""
    suffix = uuid.uuid4().hex[:8]
    email = f"jane.doe.v4.{suffix}@mykaren.test"
    password = "TestPassword123!"
    r = requests.post(
        f"{API}/auth/register",
        json={"email": email, "password": password, "full_name": "Jane Doe"},
        timeout=30,
    )
    if r.status_code != 200:
        # Fallback: try login-json with the static test user
        r2 = requests.post(
            f"{API}/auth/login-json",
            json={"email": "test@mykaren.com", "password": "Test1234!"},
            timeout=30,
        )
        r2.raise_for_status()
        return r2.json()["access_token"], "test@mykaren.com"
    return r.json()["access_token"], email


def add_credits(token, target=10):
    """Top up letter credits to at least `target`."""
    me = requests.get(f"{API}/auth/me", headers=auth(token), timeout=30).json()
    current = me.get("letter_credits", 0)
    while current < target:
        r = requests.post(f"{API}/credits/add", headers=auth(token), timeout=30)
        if r.status_code != 200:
            break
        current = r.json().get("letter_credits", current)
    return current


# ─── TASK 1 — Vault Folders CRUD ──────────────────────────────────────────────
def test_task1_folders(token):
    print("\n=== TASK 1 — Vault Folders CRUD ===")

    # 1.18 first: auth check
    r = requests.get(f"{API}/vault/folders", timeout=30)
    log("1.18 GET /vault/folders w/o token → 401", r.status_code == 401, f"got {r.status_code}")

    # 1.1 First call → auto-create 7 preset folders
    r = requests.get(f"{API}/vault/folders", headers=auth(token), timeout=30)
    ok = r.status_code == 200
    folders = r.json() if ok else []
    expected_names = {
        "Lease / Tenancy", "Custody & Family", "Insurance", "Employment",
        "Receipts & Bills", "Legal Notices", "Other Documents",
    }
    got_names = {f["name"] for f in folders}
    field_ok = all(
        all(k in f for k in ["id", "name", "icon", "color", "is_preset",
                             "preset_key", "document_count", "created_at"])
        and f["is_preset"] is True
        and f["document_count"] == 0
        for f in folders if f.get("is_preset")
    )
    log(
        "1.1 First GET → 7 preset folders auto-created",
        ok and len(folders) == 7 and got_names == expected_names and field_ok,
        f"status={r.status_code} count={len(folders)} names={got_names} fields_ok={field_ok}",
    )
    preset_by_key = {f.get("preset_key"): f for f in folders if f.get("is_preset")}
    lease_id = preset_by_key.get("lease", {}).get("id")
    insurance_id = preset_by_key.get("insurance", {}).get("id")
    employment_id = preset_by_key.get("employment", {}).get("id")

    # 1.2 Second call — no duplication
    r = requests.get(f"{API}/vault/folders", headers=auth(token), timeout=30)
    folders2 = r.json() if r.status_code == 200 else []
    log(
        "1.2 Second GET → still 7 (no duplication)",
        r.status_code == 200 and len(folders2) == 7,
        f"count={len(folders2)}",
    )

    # 1.3 Create custom folder
    r = requests.post(
        f"{API}/vault/folders",
        headers=auth(token),
        json={"name": "Apartment 2024 - Brooklyn", "icon": "home", "color": "#FF453A"},
        timeout=30,
    )
    ok = r.status_code in (200, 201)
    body = r.json() if ok else {}
    custom_id = body.get("id")
    log(
        "1.3 POST /vault/folders → create custom",
        ok and body.get("is_preset") is False and body.get("name") == "Apartment 2024 - Brooklyn",
        f"status={r.status_code} body_keys={list(body.keys())}",
    )

    # 1.4 List → 8 folders, custom present
    r = requests.get(f"{API}/vault/folders", headers=auth(token), timeout=30)
    folders3 = r.json() if r.status_code == 200 else []
    has_custom = any(f["id"] == custom_id for f in folders3)
    log(
        "1.4 GET → 8 folders incl. custom",
        len(folders3) == 8 and has_custom,
        f"count={len(folders3)} has_custom={has_custom}",
    )

    # 1.5 Patch rename custom
    r = requests.patch(
        f"{API}/vault/folders/{custom_id}",
        headers=auth(token),
        json={"name": "Brooklyn Apartment 2024"},
        timeout=30,
    )
    log(
        "1.5 PATCH /vault/folders/{id} rename",
        r.status_code == 200 and r.json().get("success") is True,
        f"status={r.status_code} body={r.text[:120]}",
    )

    # 1.6 Delete preset → 400
    r = requests.delete(f"{API}/vault/folders/{lease_id}", headers=auth(token), timeout=30)
    detail_ok = "preset" in r.text.lower()
    log(
        "1.6 DELETE preset folder → 400",
        r.status_code == 400 and detail_ok,
        f"status={r.status_code} body={r.text[:120]}",
    )

    # 1.7 Save doc into Lease preset folder
    r = requests.post(
        f"{API}/vault/save",
        headers=auth(token),
        json={
            "name": "Test Lease",
            "document_type": "lease_agreement",
            "file_type": "pdf",
            "extracted_text": "dummy text",
            "key_clauses": ["Rent clause"],
            "folder_id": lease_id,
        },
        timeout=30,
    )
    body = r.json() if r.status_code == 200 else {}
    doc_id = body.get("id")
    log(
        "1.7 POST /vault/save with lease folder_id → folder_id populated",
        r.status_code == 200 and body.get("folder_id") == lease_id,
        f"status={r.status_code} folder_id={body.get('folder_id')}",
    )

    # 1.8 Folders → lease folder document_count=1
    r = requests.get(f"{API}/vault/folders", headers=auth(token), timeout=30)
    lease_after = next((f for f in r.json() if f.get("preset_key") == "lease"), {})
    log(
        "1.8 Lease folder document_count=1",
        lease_after.get("document_count") == 1,
        f"count={lease_after.get('document_count')}",
    )

    # 1.9 List docs filtered by lease folder
    r = requests.get(
        f"{API}/vault/documents?folder_id={lease_id}",
        headers=auth(token), timeout=30,
    )
    docs = r.json() if r.status_code == 200 else []
    log(
        "1.9 GET /vault/documents?folder_id=lease → contains saved doc",
        r.status_code == 200 and any(d["id"] == doc_id for d in docs),
        f"status={r.status_code} count={len(docs)}",
    )

    # 1.10 List docs filtered by unfiled — must NOT contain that doc
    r = requests.get(
        f"{API}/vault/documents?folder_id=unfiled",
        headers=auth(token), timeout=30,
    )
    unfiled = r.json() if r.status_code == 200 else []
    log(
        "1.10 GET /vault/documents?folder_id=unfiled → does NOT contain lease doc",
        r.status_code == 200 and not any(d["id"] == doc_id for d in unfiled),
        f"status={r.status_code} count={len(unfiled)}",
    )

    # 1.11 Move doc to custom Brooklyn folder
    r = requests.patch(
        f"{API}/vault/documents/{doc_id}/move",
        headers=auth(token),
        json={"folder_id": custom_id},
        timeout=30,
    )
    log(
        "1.11 PATCH move → custom folder",
        r.status_code == 200 and r.json().get("folder_id") == custom_id,
        f"status={r.status_code} body={r.text[:120]}",
    )

    # 1.12 Confirm via GET
    r = requests.get(f"{API}/vault/documents/{doc_id}", headers=auth(token), timeout=30)
    log(
        "1.12 GET doc → folder_id is custom",
        r.status_code == 200 and r.json().get("folder_id") == custom_id,
        f"got={r.json().get('folder_id') if r.status_code == 200 else r.text[:80]}",
    )

    # 1.13 Move to null (unfile)
    r = requests.patch(
        f"{API}/vault/documents/{doc_id}/move",
        headers=auth(token),
        json={"folder_id": None},
        timeout=30,
    )
    log(
        "1.13 PATCH move → null (unfile)",
        r.status_code == 200 and r.json().get("folder_id") is None,
        f"status={r.status_code} body={r.text[:120]}",
    )

    # 1.14 Confirm null
    r = requests.get(f"{API}/vault/documents/{doc_id}", headers=auth(token), timeout=30)
    log(
        "1.14 GET doc → folder_id is null",
        r.status_code == 200 and r.json().get("folder_id") is None,
        f"got={r.json().get('folder_id') if r.status_code == 200 else r.text[:80]}",
    )

    # 1.15 Delete custom folder
    r = requests.delete(f"{API}/vault/folders/{custom_id}", headers=auth(token), timeout=30)
    log(
        "1.15 DELETE custom folder",
        r.status_code == 200 and r.json().get("success") is True,
        f"status={r.status_code}",
    )
    # Verify removed
    r = requests.get(f"{API}/vault/folders", headers=auth(token), timeout=30)
    still = any(f["id"] == custom_id for f in r.json())
    log("1.15b custom folder gone from list", not still, f"still={still}")

    # 1.16 Save with invalid folder_id → 400
    r = requests.post(
        f"{API}/vault/save",
        headers=auth(token),
        json={
            "name": "Bad", "document_type": "other", "file_type": "pdf",
            "extracted_text": "x", "folder_id": "fake-id-xyz",
        },
        timeout=30,
    )
    log(
        "1.16 POST /vault/save with invalid folder_id → 400",
        r.status_code == 400 and "invalid folder" in r.text.lower(),
        f"status={r.status_code} body={r.text[:120]}",
    )

    # 1.17 Move with invalid folder_id → 400
    r = requests.patch(
        f"{API}/vault/documents/{doc_id}/move",
        headers=auth(token),
        json={"folder_id": "fake-id-xyz"},
        timeout=30,
    )
    log(
        "1.17 PATCH move with invalid folder_id → 400",
        r.status_code == 400,
        f"status={r.status_code} body={r.text[:120]}",
    )

    return {
        "lease_id": lease_id,
        "insurance_id": insurance_id,
        "employment_id": employment_id,
        "doc_id": doc_id,
    }


# ─── TASK 2 — State-Aware Letter Prompts ──────────────────────────────────────
def test_task2_state_aware(token):
    print("\n=== TASK 2 — State-Aware Letter Prompts ===")
    add_credits(token, target=10)

    # 2.1 Set US California profile
    r = requests.put(
        f"{API}/users/profile",
        headers=auth(token),
        json={
            "full_name": "Jane Doe", "city": "San Francisco", "state": "California",
            "postcode": "94102", "country": "United States", "address_line_1": "123 Main St",
        },
        timeout=30,
    )
    log("2.1 PUT profile US California", r.status_code == 200, f"status={r.status_code}")

    # 2.2 Generate landlord letter — expect CA reference
    r = requests.post(
        f"{API}/letters/generate",
        headers=auth(token),
        json={
            "category": "landlord",
            "form_data": {
                "landlord_name": "Acme Realty",
                "property_address": "123 Main St",
                "issue": "Heating broken since Nov 1",
                "tenant_name": "Jane Doe",
            },
        },
        timeout=120,
    )
    body = r.json() if r.status_code == 200 else {}
    text = (body.get("letter_text") or "").lower()
    ca_keywords = ["california", "civil code", "§1941", "§ 1941", "1941", "1942"]
    matched_ca = [k for k in ca_keywords if k in text]
    has_warning = "mykaren cannot validate" in text
    log(
        "2.2 Letter (US+CA) cites California statutes",
        r.status_code == 200 and len(matched_ca) > 0 and not has_warning,
        f"status={r.status_code} matched={matched_ca} has_warning={has_warning} len={len(text)}",
    )

    # 2.3 Clear state
    r = requests.put(
        f"{API}/users/profile",
        headers=auth(token),
        json={"state": ""},
        timeout=30,
    )
    log("2.3 PUT profile state=''", r.status_code == 200, f"status={r.status_code}")

    # 2.4 Generate landlord letter — expect "without your state" warning
    r = requests.post(
        f"{API}/letters/generate",
        headers=auth(token),
        json={
            "category": "landlord",
            "form_data": {
                "landlord_name": "Acme Realty",
                "property_address": "123 Main St",
                "issue": "Heating broken since Nov 1",
                "tenant_name": "Jane Doe",
            },
        },
        timeout=120,
    )
    body = r.json() if r.status_code == 200 else {}
    text = (body.get("letter_text") or "").lower()
    warn_keywords = ["without your state", "personal details", "cannot validate", "cannot reference"]
    matched_warn = [k for k in warn_keywords if k in text]
    log(
        "2.4 Letter (US no state) includes warning note",
        r.status_code == 200 and len(matched_warn) > 0,
        f"status={r.status_code} matched={matched_warn} len={len(text)}",
    )

    # 2.5 Set non-US (UK) user
    r = requests.put(
        f"{API}/users/profile",
        headers=auth(token),
        json={"country": "United Kingdom", "state": ""},
        timeout=30,
    )
    log("2.5 PUT profile country=UK", r.status_code == 200, f"status={r.status_code}")

    # 2.6 Generate landlord letter — expect UK references, NO US warning
    r = requests.post(
        f"{API}/letters/generate",
        headers=auth(token),
        json={
            "category": "landlord",
            "form_data": {
                "landlord_name": "Acme",
                "issue": "Mould",
            },
        },
        timeout=120,
    )
    body = r.json() if r.status_code == 200 else {}
    text = (body.get("letter_text") or "").lower()
    no_us_warn = ("without your state" not in text) and ("mykaren cannot validate" not in text)
    uk_keywords = ["landlord and tenant act", "1985", "section 11", "s.11", "united kingdom"]
    matched_uk = [k for k in uk_keywords if k in text]
    log(
        "2.6 Letter (UK) → no US warning AND UK law references",
        r.status_code == 200 and no_us_warn and len(matched_uk) > 0,
        f"status={r.status_code} no_us_warn={no_us_warn} uk_matched={matched_uk} len={len(text)}",
    )


# ─── TASK 3 — Auto-Save Letter to Vault Folder ────────────────────────────────
def test_task3_auto_save(token, ctx):
    print("\n=== TASK 3 — Auto-Save Letter to Vault Folder ===")
    add_credits(token, target=10)

    lease_id = ctx["lease_id"]
    insurance_id = ctx["insurance_id"]
    employment_id = ctx["employment_id"]

    # 3.1 Reset profile to US California
    r = requests.put(
        f"{API}/users/profile",
        headers=auth(token),
        json={
            "full_name": "Jane Doe", "city": "San Francisco", "state": "California",
            "postcode": "94102", "country": "United States", "address_line_1": "123 Main St",
        },
        timeout=30,
    )
    log("3.1 PUT profile back to US/CA", r.status_code == 200, f"status={r.status_code}")

    # 3.2 GET folders → grab lease id (already have it). Verify name.
    r = requests.get(f"{API}/vault/folders", headers=auth(token), timeout=30)
    folders = r.json() if r.status_code == 200 else []
    lease_folder = next((f for f in folders if f.get("preset_key") == "lease"), None)
    log(
        "3.2 GET /vault/folders → lease folder exists",
        bool(lease_folder) and lease_folder.get("name") == "Lease / Tenancy",
        f"name={lease_folder.get('name') if lease_folder else None}",
    )

    # 3.3 Save Tenancy Agreement doc into lease folder
    r = requests.post(
        f"{API}/vault/save",
        headers=auth(token),
        json={
            "name": "Tenancy Agreement",
            "document_type": "lease_agreement",
            "file_type": "pdf",
            "extracted_text": "Tenancy agreement between landlord and tenant. Rent $1500/month. Lease ref ABC.",
            "key_clauses": ["Rent: $1500/mo"],
            "folder_id": lease_id,
        },
        timeout=30,
    )
    body = r.json() if r.status_code == 200 else {}
    vault_doc_id = body.get("id")
    log(
        "3.3 Save Tenancy Agreement to lease folder",
        r.status_code == 200 and body.get("folder_id") == lease_id,
        f"status={r.status_code} id={vault_doc_id}",
    )

    # 3.4 Generate landlord letter w/ attached vault doc
    r = requests.post(
        f"{API}/letters/generate",
        headers=auth(token),
        json={
            "category": "landlord",
            "form_data": {
                "landlord_name": "Acme",
                "issue": "Mould",
                "tenant_name": "Jane Doe",
                "document_context": "Lease ref ABC; Rent $1500/mo",
            },
            "attached_vault_doc_ids": [vault_doc_id],
        },
        timeout=120,
    )
    body = r.json() if r.status_code == 200 else {}
    letter_id = body.get("id")
    saved_id = body.get("saved_to_folder_id")
    saved_name = body.get("saved_to_folder_name")
    log(
        "3.4 generate w/ attached doc → saved_to_folder = lease",
        r.status_code == 200 and saved_id == lease_id and saved_name == "Lease / Tenancy",
        f"status={r.status_code} saved_id={saved_id} saved_name={saved_name}",
    )

    # 3.5 List docs in lease folder → original + new letter doc
    r = requests.get(
        f"{API}/vault/documents?folder_id={lease_id}",
        headers=auth(token), timeout=30,
    )
    docs = r.json() if r.status_code == 200 else []
    has_orig = any(d["id"] == vault_doc_id for d in docs)
    letter_entry = next(
        (d for d in docs if d.get("file_type") == "letter" and d.get("letter_id") == letter_id),
        None,
    )
    name_ok = bool(letter_entry) and letter_entry.get("name", "").startswith("Letter — ")
    log(
        "3.5 lease folder contains original + letter entry",
        r.status_code == 200 and has_orig and bool(letter_entry) and name_ok,
        f"count={len(docs)} has_orig={has_orig} letter_entry={bool(letter_entry)} name_ok={name_ok}",
    )

    # 3.6 GET letter by id → has saved_to_folder fields
    r = requests.get(f"{API}/letters/{letter_id}", headers=auth(token), timeout=30)
    body = r.json() if r.status_code == 200 else {}
    log(
        "3.6 GET /letters/{id} → saved_to_folder_id/name populated",
        r.status_code == 200
        and body.get("saved_to_folder_id") == lease_id
        and body.get("saved_to_folder_name") == "Lease / Tenancy",
        f"status={r.status_code} sid={body.get('saved_to_folder_id')} sname={body.get('saved_to_folder_name')}",
    )

    # 3.7 GET history → first item has saved_to_folder fields
    r = requests.get(f"{API}/letters/history", headers=auth(token), timeout=30)
    items = r.json() if r.status_code == 200 else []
    first = next((it for it in items if it["id"] == letter_id), items[0] if items else {})
    log(
        "3.7 GET /letters/history first letter has folder fields",
        r.status_code == 200
        and first.get("saved_to_folder_id") == lease_id
        and first.get("saved_to_folder_name") == "Lease / Tenancy",
        f"status={r.status_code} sid={first.get('saved_to_folder_id')} sname={first.get('saved_to_folder_name')}",
    )

    # 3.8 Generate without attachments → no auto-save
    r = requests.post(
        f"{API}/letters/generate",
        headers=auth(token),
        json={
            "category": "flight",
            "form_data": {
                "airline": "BA", "flight_number": "BA123",
                "issue": "delayed 5h",
            },
        },
        timeout=120,
    )
    body = r.json() if r.status_code == 200 else {}
    log(
        "3.8 generate WITHOUT attachments → saved_to_folder_id is null",
        r.status_code == 200 and body.get("saved_to_folder_id") in (None, "")
        and body.get("saved_to_folder_name") in (None, ""),
        f"status={r.status_code} sid={body.get('saved_to_folder_id')} sname={body.get('saved_to_folder_name')}",
    )

    # 3.9 Edge case: 2 attached docs from DIFFERENT folders → fallback to category preset
    # Save doc A in Insurance, doc B in Employment
    r = requests.post(
        f"{API}/vault/save",
        headers=auth(token),
        json={
            "name": "Insurance Policy",
            "document_type": "insurance_policy",
            "file_type": "pdf",
            "extracted_text": "Health insurance policy details.",
            "folder_id": insurance_id,
        },
        timeout=30,
    )
    doc_a = r.json().get("id") if r.status_code == 200 else None

    r = requests.post(
        f"{API}/vault/save",
        headers=auth(token),
        json={
            "name": "Employment Contract",
            "document_type": "employment_contract",
            "file_type": "pdf",
            "extracted_text": "Employment contract terms.",
            "folder_id": employment_id,
        },
        timeout=30,
    )
    doc_b = r.json().get("id") if r.status_code == 200 else None

    log(
        "3.9a Saved docs A (insurance) + B (employment)",
        bool(doc_a) and bool(doc_b),
        f"a={doc_a} b={doc_b}",
    )

    # work category → fallback preset = employment
    r = requests.post(
        f"{API}/letters/generate",
        headers=auth(token),
        json={
            "category": "work",
            "form_data": {
                "employer_name": "Acme Corp",
                "issue": "Unpaid overtime for 3 months",
                "employee_name": "Jane Doe",
            },
            "attached_vault_doc_ids": [doc_a, doc_b],
        },
        timeout=120,
    )
    body = r.json() if r.status_code == 200 else {}
    log(
        "3.9b work letter w/ docs from 2 folders → falls back to Employment preset",
        r.status_code == 200 and body.get("saved_to_folder_id") == employment_id
        and body.get("saved_to_folder_name") == "Employment",
        f"status={r.status_code} sid={body.get('saved_to_folder_id')} sname={body.get('saved_to_folder_name')}",
    )


def main():
    print(f"BASE_URL = {BASE_URL}")
    token, email = login_or_register()
    print(f"Authenticated as: {email}")

    ctx = test_task1_folders(token)
    test_task2_state_aware(token)
    test_task3_auto_save(token, ctx)

    print("\n=== SUMMARY ===")
    passed = sum(1 for r in results if r["ok"])
    total = len(results)
    print(f"{passed}/{total} checks passed")
    for r in results:
        if not r["ok"]:
            print(f"  FAIL: {r['name']}: {r['detail']}")
    sys.exit(0 if passed == total else 1)


if __name__ == "__main__":
    main()
