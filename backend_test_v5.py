"""
Backend tests for ITERATION 5 — MyKaren
Tasks:
  A. Custody chat persistence (consumer + family tier)
  B. Letter Edit + Regenerate
  C. DELETE /api/users/me (full erasure)
"""
import os
import sys
import json
import uuid
import time
import requests

BASE = os.environ.get("BACKEND_URL") or "https://consumer-advocate-1.preview.emergentagent.com"
API = f"{BASE}/api"

TEST_EMAIL = "test@mykaren.com"
TEST_PASSWORD = "Test1234!"

results = []  # list of (label, pass_bool, info)


def record(label, ok, info=""):
    status = "PASS" if ok else "FAIL"
    results.append((label, ok, info))
    print(f"[{status}] {label}: {info}")


def login_json(email, password):
    r = requests.post(f"{API}/auth/login-json", json={"email": email, "password": password}, timeout=30)
    return r


def hdr(token):
    return {"Authorization": f"Bearer {token}"}


def main():
    # ─── PRE: login as primary test user ───
    r = login_json(TEST_EMAIL, TEST_PASSWORD)
    if r.status_code != 200:
        print(f"!! Login failed: {r.status_code} {r.text}")
        sys.exit(1)
    token = r.json()["access_token"]
    print(f"-- Logged in as {TEST_EMAIL}")

    # ============================================================
    # TASK A — Custody chat persistence
    # ============================================================
    print("\n=== TASK A — Custody chat persistence ===")

    # A1. Bump to consumer
    r = requests.post(f"{API}/subscription/update", json={"plan": "consumer"}, headers=hdr(token), timeout=30)
    record("A1 POST /subscription/update consumer", r.status_code == 200 and r.json().get("subscription_tier") == "consumer",
           f"status={r.status_code} body={r.text[:200]}")

    # A2. New custody chat (no session id)
    r = requests.post(f"{API}/custody/chat", json={"message": "What is joint custody?"}, headers=hdr(token), timeout=90)
    sid1 = None
    if r.status_code == 200:
        body = r.json()
        sid1 = body.get("session_id")
        ok_a2 = bool(sid1) and bool(body.get("reply"))
    else:
        ok_a2 = False
    record("A2 POST /custody/chat new session",
           ok_a2 and r.status_code == 200,
           f"status={r.status_code} session_id={sid1}")

    if not sid1:
        print("!! Cannot continue Task A without a session_id")
    else:
        # A3. List sessions; check title and message_count >= 2
        r = requests.get(f"{API}/custody/sessions", headers=hdr(token), timeout=30)
        sessions = r.json() if r.status_code == 200 else []
        sess = next((s for s in sessions if s.get("id") == sid1), None)
        ok_a3 = (
            r.status_code == 200
            and sess is not None
            and sess.get("message_count", 0) >= 2
            and bool(sess.get("title"))
        )
        record("A3 GET /custody/sessions contains new session, mc>=2, title set", ok_a3,
               f"status={r.status_code} match={sess}")

        # A4. Continue same session
        r = requests.post(f"{API}/custody/chat",
                          json={"message": "And visitation rights?", "session_id": sid1},
                          headers=hdr(token), timeout=90)
        sid_returned = r.json().get("session_id") if r.status_code == 200 else None
        ok_a4 = r.status_code == 200 and sid_returned == sid1
        record("A4 POST /custody/chat continue session", ok_a4,
               f"status={r.status_code} returned={sid_returned}")

        # A5. message_count == 4
        r = requests.get(f"{API}/custody/sessions", headers=hdr(token), timeout=30)
        sess = next((s for s in r.json() if s.get("id") == sid1), None) if r.status_code == 200 else None
        ok_a5 = sess is not None and sess.get("message_count") == 4
        record("A5 message_count == 4", ok_a5, f"sess={sess}")

        # A6. Get messages
        r = requests.get(f"{API}/custody/sessions/{sid1}/messages", headers=hdr(token), timeout=30)
        msgs = r.json() if r.status_code == 200 else []
        roles = [m.get("role") for m in msgs]
        contents_ok = all(bool(m.get("content")) for m in msgs)
        ok_a6 = r.status_code == 200 and roles == ["user", "assistant", "user", "assistant"] and contents_ok
        record("A6 GET messages — 4 alternating", ok_a6,
               f"status={r.status_code} roles={roles} contents_nonempty={contents_ok}")

        # A7. fake-id 404
        r = requests.get(f"{API}/custody/sessions/fake-id/messages", headers=hdr(token), timeout=30)
        record("A7 GET sessions/fake-id/messages -> 404", r.status_code == 404, f"status={r.status_code}")

        # A8. New session 2
        r = requests.post(f"{API}/custody/chat", json={"message": "Modification request?"},
                          headers=hdr(token), timeout=90)
        sid2 = r.json().get("session_id") if r.status_code == 200 else None
        record("A8 POST /custody/chat session 2", r.status_code == 200 and bool(sid2),
               f"status={r.status_code} sid2={sid2}")

        if sid2:
            # A9. Delete session 2
            r = requests.delete(f"{API}/custody/sessions/{sid2}", headers=hdr(token), timeout=30)
            ok_a9 = r.status_code == 200 and r.json().get("success") is True
            record("A9 DELETE /custody/sessions/{sid2}", ok_a9, f"status={r.status_code} body={r.text[:200]}")

            # A10. Get messages of deleted session -> 404
            r = requests.get(f"{API}/custody/sessions/{sid2}/messages", headers=hdr(token), timeout=30)
            record("A10 GET messages of deleted session -> 404", r.status_code == 404, f"status={r.status_code}")

    # A11. No auth
    r = requests.post(f"{API}/custody/chat", json={"message": "Hi"}, timeout=30)
    record("A11 POST /custody/chat no auth -> 401", r.status_code == 401, f"status={r.status_code}")

    # A12. Free tier -> 402
    r = requests.post(f"{API}/subscription/update", json={"plan": "free"}, headers=hdr(token), timeout=30)
    if r.status_code != 200:
        record("A12 (precondition) revert to free", False, f"status={r.status_code} body={r.text[:200]}")
    r = requests.post(f"{API}/custody/chat", json={"message": "Test"}, headers=hdr(token), timeout=30)
    record("A12 POST /custody/chat as free -> 402", r.status_code == 402,
           f"status={r.status_code} body={r.text[:200]}")

    # ============================================================
    # TASK B — Letter Edit + Regenerate
    # ============================================================
    print("\n=== TASK B — Letter Edit + Regenerate ===")

    # B1. consumer + credits
    r = requests.post(f"{API}/subscription/update", json={"plan": "consumer"}, headers=hdr(token), timeout=30)
    # ensure letter_credits >= 3
    r = requests.post(f"{API}/credits/add", headers=hdr(token), timeout=30)
    credits = r.json().get("letter_credits") if r.status_code == 200 else None
    record("B1 ensure credits >=3 (consumer + add)", r.status_code == 200 and credits is not None and credits >= 3,
           f"credits={credits}")

    # B2. Generate letter
    payload = {
        "category": "flight",
        "form_data": {"airline": "BA", "flight_number": "BA999", "issue": "delayed 6h"},
    }
    r = requests.post(f"{API}/letters/generate", json=payload, headers=hdr(token), timeout=120)
    letter_id_1 = None
    original_text = None
    if r.status_code == 200:
        body = r.json()
        letter_id_1 = body.get("id")
        original_text = body.get("letter_text")
    record("B2 POST /letters/generate flight",
           r.status_code == 200 and bool(letter_id_1) and bool(original_text),
           f"status={r.status_code} id={letter_id_1} len={len(original_text or '')}")

    if not letter_id_1:
        print("!! Cannot continue Task B without letter_id_1")
    else:
        # B3. PATCH letter manually edit
        manual_text = "MANUALLY EDITED LETTER BODY\nLine 2"
        r = requests.patch(f"{API}/letters/{letter_id_1}", json={"letter_text": manual_text},
                           headers=hdr(token), timeout=30)
        ok_b3 = r.status_code == 200 and r.json().get("success") is True
        record("B3 PATCH /letters/{id} manual edit", ok_b3, f"status={r.status_code} body={r.text[:200]}")

        # B4. GET letter -> letter_text matches
        r = requests.get(f"{API}/letters/{letter_id_1}", headers=hdr(token), timeout=30)
        got = r.json().get("letter_text") if r.status_code == 200 else None
        record("B4 GET /letters/{id} reflects edit", r.status_code == 200 and got == manual_text,
               f"status={r.status_code} got_len={len(got or '')} match={got == manual_text}")

        # B5. PATCH empty -> 400
        r = requests.patch(f"{API}/letters/{letter_id_1}", json={"letter_text": "   "},
                           headers=hdr(token), timeout=30)
        record("B5 PATCH empty letter_text -> 400", r.status_code == 400, f"status={r.status_code}")

        # B6. PATCH fake-id -> 404
        r = requests.patch(f"{API}/letters/fake-id", json={"letter_text": "x"}, headers=hdr(token), timeout=30)
        record("B6 PATCH fake-id -> 404", r.status_code == 404, f"status={r.status_code}")

        # B7. Regenerate
        r = requests.post(f"{API}/letters/{letter_id_1}/regenerate",
                          json={"extra_instructions": "Make it shorter and firmer"},
                          headers=hdr(token), timeout=120)
        new_id = None
        new_text = None
        if r.status_code == 200:
            b = r.json()
            new_id = b.get("id")
            new_text = b.get("letter_text")
        record("B7 POST /letters/{id}/regenerate -> new letter",
               r.status_code == 200 and bool(new_id) and new_id != letter_id_1 and bool(new_text),
               f"status={r.status_code} new_id={new_id} new_len={len(new_text or '')}")

        # B8. History contains both, with letter_id_1 having edited body
        r = requests.get(f"{API}/letters/history", headers=hdr(token), timeout=30)
        hist = r.json() if r.status_code == 200 else []
        old_in = next((l for l in hist if l.get("id") == letter_id_1), None)
        new_in = next((l for l in hist if l.get("id") == new_id), None) if new_id else None
        ok_b8 = (
            r.status_code == 200
            and old_in is not None and old_in.get("letter_text") == manual_text
            and new_in is not None
        )
        record("B8 GET /letters/history has both, edited body preserved", ok_b8,
               f"status={r.status_code} old_match={old_in is not None and old_in.get('letter_text') == manual_text} new_match={new_in is not None}")

    # ============================================================
    # TASK C — DELETE /api/users/me
    # ============================================================
    print("\n=== TASK C — DELETE /api/users/me ===")

    # C1. Register fresh disposable user
    suffix = uuid.uuid4().hex[:8]
    disp_email = f"disposable_{suffix}@test.com"
    disp_pwd = "DisposablePwd123!"
    r = requests.post(f"{API}/auth/register",
                      json={"email": disp_email, "password": disp_pwd, "full_name": "Disposable Test"},
                      timeout=30)
    if r.status_code != 200:
        record("C1 register disposable user", False, f"status={r.status_code} body={r.text[:200]}")
        # Done; can't proceed
    else:
        disp_token = r.json()["access_token"]
        record("C1 register disposable user", True, f"email={disp_email}")

        # Upgrade to consumer to enable custody
        r = requests.post(f"{API}/subscription/update", json={"plan": "consumer"},
                          headers=hdr(disp_token), timeout=30)

        # C2a. Save 1 vault doc
        vault_payload = {
            "name": "Test Lease.pdf",
            "document_type": "lease_agreement",
            "file_type": "pdf",
            "summary": "Test lease summary",
            "extracted_text": "This is a test lease agreement.",
            "key_clauses": ["Rent £1000/month"],
            "parties": ["John Doe", "Acme Lettings"],
            "important_dates": ["2026-01-01"],
            "financial_figures": ["£1000"],
        }
        r = requests.post(f"{API}/vault/save", json=vault_payload, headers=hdr(disp_token), timeout=30)
        record("C2a POST /vault/save", r.status_code == 200, f"status={r.status_code}")

        # C2b. Create custom folder
        r = requests.post(f"{API}/vault/folders", json={"name": "Personal Stuff"},
                          headers=hdr(disp_token), timeout=30)
        record("C2b POST /vault/folders create custom", r.status_code == 200, f"status={r.status_code}")

        # C2c. Generate 1 letter (need credits)
        # Disposable user has 1 free credit by default; flight is non-premium so 1 free credit suffices.
        r = requests.post(f"{API}/letters/generate",
                          json={"category": "flight", "form_data": {"airline": "X", "flight_number": "X1", "issue": "delay"}},
                          headers=hdr(disp_token), timeout=120)
        record("C2c POST /letters/generate", r.status_code == 200,
               f"status={r.status_code} body={r.text[:200] if r.status_code != 200 else 'ok'}")

        # C2d. Send 1 custody chat (now consumer)
        r = requests.post(f"{API}/custody/chat", json={"message": "Custody question for deletion test"},
                          headers=hdr(disp_token), timeout=90)
        record("C2d POST /custody/chat", r.status_code == 200, f"status={r.status_code}")

        # C3. DELETE /api/users/me
        r = requests.delete(f"{API}/users/me", headers=hdr(disp_token), timeout=60)
        deleted = r.json().get("deleted") if r.status_code == 200 else {}
        ok_c3 = (
            r.status_code == 200
            and deleted.get("letters", 0) > 0
            and deleted.get("vault_documents", 0) > 0
            and deleted.get("vault_folders", 0) > 0
            and deleted.get("custody_sessions", 0) > 0
            and deleted.get("custody_messages", 0) > 0
        )
        record("C3 DELETE /users/me with non-zero counts", ok_c3,
               f"status={r.status_code} deleted={deleted}")

        # C4. /auth/me with same token -> 401
        r = requests.get(f"{API}/auth/me", headers=hdr(disp_token), timeout=30)
        record("C4 GET /auth/me after delete -> 401", r.status_code == 401, f"status={r.status_code}")

        # C5. Login attempt -> 401
        r = login_json(disp_email, disp_pwd)
        record("C5 login disposable creds -> 401", r.status_code == 401, f"status={r.status_code}")

    # SUMMARY
    print("\n" + "=" * 60)
    total = len(results)
    passed = sum(1 for _, ok, _ in results if ok)
    print(f"RESULT: {passed}/{total} PASS")
    failed = [(l, i) for l, ok, i in results if not ok]
    if failed:
        print("\nFAILURES:")
        for l, i in failed:
            print(f"  - {l}: {i}")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
