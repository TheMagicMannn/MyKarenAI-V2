"""Smoke test for new MyKaren billing endpoints."""
import os
import sys
import requests

BASE = os.environ.get("BACKEND_URL", "https://consumer-advocate-1.preview.emergentagent.com").rstrip("/") + "/api"
EMAIL = "test@mykaren.com"
PWD = "Test1234!"

results = []

def assert_eq(name, got, want):
    ok = got == want
    results.append((name, ok, f"got={got!r} want={want!r}"))
    print(f"{'PASS' if ok else 'FAIL'} {name}: got={got!r} want={want!r}")
    return ok

def login():
    r = requests.post(f"{BASE}/auth/login-json", json={"email": EMAIL, "password": PWD}, timeout=30)
    print("Login status:", r.status_code, r.text[:200])
    r.raise_for_status()
    return r.json()["access_token"]

def me(tok):
    r = requests.get(f"{BASE}/auth/me", headers={"Authorization": f"Bearer {tok}"}, timeout=30)
    r.raise_for_status()
    return r.json()

def main():
    tok = login()
    auth = {"Authorization": f"Bearer {tok}"}

    # 1) RC sync → consumer
    r = requests.post(f"{BASE}/billing/revenuecat/sync", headers=auth, json={
        "rc_user_id": "$RCAnonymousID:abc123",
        "active_entitlements": ["consumer"],
        "plan": "consumer"
    }, timeout=30)
    print("\n[1] RC sync consumer:", r.status_code, r.text)
    assert_eq("1.status", r.status_code, 200)
    body = r.json()
    assert_eq("1.success", body.get("success"), True)
    assert_eq("1.tier", body.get("subscription_tier"), "consumer")
    u = me(tok)
    assert_eq("1.me_tier", u.get("subscription_tier"), "consumer")

    # 2) RC sync → family
    r = requests.post(f"{BASE}/billing/revenuecat/sync", headers=auth, json={
        "rc_user_id": "$RCAnonymousID:abc123",
        "active_entitlements": ["family_premium", "family"],
        "plan": "family"
    }, timeout=30)
    print("\n[2] RC sync family:", r.status_code, r.text)
    assert_eq("2.status", r.status_code, 200)
    assert_eq("2.tier", r.json().get("subscription_tier"), "family")
    u = me(tok)
    assert_eq("2.me_tier", u.get("subscription_tier"), "family")

    # 3) RC sync → free
    r = requests.post(f"{BASE}/billing/revenuecat/sync", headers=auth, json={
        "rc_user_id": "$RCAnonymousID:abc123",
        "active_entitlements": [],
        "plan": "free"
    }, timeout=30)
    print("\n[3] RC sync free:", r.status_code, r.text)
    assert_eq("3.status", r.status_code, 200)
    assert_eq("3.tier", r.json().get("subscription_tier"), "free")
    u = me(tok)
    assert_eq("3.me_tier", u.get("subscription_tier"), "free")

    # 4) RC sync no auth → 401
    r = requests.post(f"{BASE}/billing/revenuecat/sync", json={
        "rc_user_id": "x", "active_entitlements": [], "plan": "free"
    }, timeout=30)
    print("\n[4] RC sync no auth:", r.status_code, r.text[:200])
    assert_eq("4.status", r.status_code, 401)

    # 5) Stripe checkout
    r = requests.post(f"{BASE}/billing/stripe/checkout-session", headers=auth, json={
        "plan": "consumer", "currency": "usd"
    }, timeout=30)
    print("\n[5] Stripe checkout:", r.status_code, r.text)
    assert_eq("5.status", r.status_code, 200)
    body = r.json()
    assert_eq("5.mode", body.get("mode"), "dummy")
    assert_eq("5.url", body.get("url"), "dummy")
    has_session_id = bool(body.get("session_id"))
    assert_eq("5.session_id_present", has_session_id, True)

    # 6) Stripe webhook (no auth)
    r = requests.post(f"{BASE}/billing/stripe/webhook", json={
        "type": "checkout.session.completed", "data": {}
    }, timeout=30)
    print("\n[6] Stripe webhook:", r.status_code, r.text)
    assert_eq("6.status", r.status_code, 200)
    assert_eq("6.received", r.json().get("received"), True)

    # 7) RevenueCat webhook (no auth)
    r = requests.post(f"{BASE}/billing/revenuecat/webhook", json={
        "event": {
            "type": "INITIAL_PURCHASE",
            "app_user_id": "some_id",
            "product_id": "family_monthly",
        }
    }, timeout=30)
    print("\n[7] RC webhook:", r.status_code, r.text)
    assert_eq("7.status", r.status_code, 200)
    body = r.json()
    assert_eq("7.received", body.get("received"), True)
    assert_eq("7.event_type", body.get("event_type"), "INITIAL_PURCHASE")

    # Reset to free for cleanliness
    requests.post(f"{BASE}/billing/revenuecat/sync", headers=auth, json={
        "rc_user_id": "$RCAnonymousID:abc123", "active_entitlements": [], "plan": "free"
    }, timeout=30)

    print("\n=== Summary ===")
    fails = [r for r in results if not r[1]]
    for n, ok, info in results:
        print(f"  {'PASS' if ok else 'FAIL'} {n}  {info}")
    print(f"\nTotal: {len(results)}, Passed: {len(results)-len(fails)}, Failed: {len(fails)}")
    if fails:
        sys.exit(1)

if __name__ == "__main__":
    main()
