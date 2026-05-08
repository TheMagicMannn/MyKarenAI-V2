"""MyKaren API tests - auth, letters, subscription"""
import pytest
import requests
import os

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "").rstrip("/")

TEST_EMAIL = "test@mykaren.com"
TEST_PASSWORD = "Test1234!"
NEW_TEST_EMAIL = "TEST_newuser_pytest@mykaren.com"


@pytest.fixture(scope="module")
def auth_token():
    resp = requests.post(f"{BASE_URL}/api/auth/login-json", json={"email": TEST_EMAIL, "password": TEST_PASSWORD})
    assert resp.status_code == 200, f"Login failed: {resp.text}"
    return resp.json()["access_token"]


@pytest.fixture(scope="module")
def auth_headers(auth_token):
    return {"Authorization": f"Bearer {auth_token}"}


class TestHealth:
    def test_health_check(self):
        resp = requests.get(f"{BASE_URL}/api/")
        assert resp.status_code == 200
        assert "MyKaren" in resp.json().get("message", "")


class TestAuth:
    def test_login_json(self):
        resp = requests.post(f"{BASE_URL}/api/auth/login-json", json={"email": TEST_EMAIL, "password": TEST_PASSWORD})
        assert resp.status_code == 200
        data = resp.json()
        assert "access_token" in data
        assert data["email"] == TEST_EMAIL
        assert "subscription_tier" in data

    def test_login_wrong_password(self):
        resp = requests.post(f"{BASE_URL}/api/auth/login-json", json={"email": TEST_EMAIL, "password": "wrong"})
        assert resp.status_code == 401

    def test_register_duplicate_email(self):
        resp = requests.post(f"{BASE_URL}/api/auth/register", json={"email": TEST_EMAIL, "password": TEST_PASSWORD})
        assert resp.status_code == 409

    def test_register_new_user(self):
        # cleanup first if exists
        resp = requests.post(f"{BASE_URL}/api/auth/register", json={
            "email": NEW_TEST_EMAIL, "password": "Test1234!", "full_name": "Test Pytest User"
        })
        # might be 201 or 409 if already exists
        assert resp.status_code in (200, 201, 409)

    def test_get_me(self, auth_headers):
        resp = requests.get(f"{BASE_URL}/api/auth/me", headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["email"] == TEST_EMAIL
        assert "subscription_tier" in data
        assert "letter_credits" in data


class TestLetters:
    def test_get_history(self, auth_headers):
        resp = requests.get(f"{BASE_URL}/api/letters/history", headers=auth_headers)
        assert resp.status_code == 200
        assert isinstance(resp.json(), list)

    def test_history_unauthorized(self):
        resp = requests.get(f"{BASE_URL}/api/letters/history")
        assert resp.status_code == 401


class TestSubscription:
    def test_update_subscription_consumer(self, auth_headers):
        resp = requests.post(f"{BASE_URL}/api/subscription/update", json={"plan": "consumer"}, headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["success"] is True
        assert data["subscription_tier"] == "consumer"

    def test_update_subscription_invalid_plan(self, auth_headers):
        resp = requests.post(f"{BASE_URL}/api/subscription/update", json={"plan": "invalid"}, headers=auth_headers)
        assert resp.status_code == 400

    def test_add_credits(self, auth_headers):
        resp = requests.post(f"{BASE_URL}/api/credits/add", headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["success"] is True
        assert "letter_credits" in data

    def test_revert_to_free(self, auth_headers):
        """Cleanup: revert test user back to free tier"""
        resp = requests.post(f"{BASE_URL}/api/subscription/update", json={"plan": "free"}, headers=auth_headers)
        assert resp.status_code == 200
