import pytest
from fastapi.responses import RedirectResponse
from fastapi.testclient import TestClient

from app import main
from app.auth import get_oauth


class FakeResponse:
    def __init__(self, data):
        self._data = data

    def json(self):
        return self._data


class FakeKakao:
    user_id = 12345

    async def authorize_redirect(self, request, redirect_uri):
        return RedirectResponse(
            f"https://kauth.kakao.com/oauth/authorize?redirect_uri={redirect_uri}"
        )

    async def authorize_access_token(self, request):
        return {"access_token": "t"}

    async def get(self, url, token):
        assert url == "v2/user/me"
        return FakeResponse(
            {"id": FakeKakao.user_id, "kakao_account": {"profile": {"nickname": "캐피"}}}
        )


class FakeOAuth:
    def create_client(self, name):
        return FakeKakao() if name == "kakao" else None


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path}/a.db")
    monkeypatch.setenv("MARKET_SOURCE", "demo")
    monkeypatch.setenv("LLM_API_KEY", "")
    monkeypatch.setenv("KAKAO_CLIENT_ID", "kakao-key")
    from app import config, db

    config.get_settings.cache_clear()
    db.get_engine.cache_clear()
    db._sessionmaker.cache_clear()
    main.get_market.cache_clear()
    main.get_coach.cache_clear()
    main.app.dependency_overrides[get_oauth] = lambda: FakeOAuth()
    FakeKakao.user_id = 12345
    yield TestClient(main.app)
    main.app.dependency_overrides.clear()
    config.get_settings.cache_clear()


def callback(c, expect="new"):
    r = c.get("/auth/kakao/callback", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == f"/?login={expect}"


def test_login_redirects_to_kakao(client):
    r = client.get("/auth/kakao/login", follow_redirects=False)
    assert r.status_code in (302, 307)
    assert "kauth.kakao.com" in r.headers["location"]
    assert "/auth/kakao/callback" in r.headers["location"]
    assert client.get("/auth/naver/login", follow_redirects=False).status_code == 404


def test_signup_keeps_guest_account_and_other_device_continues(client):
    assert client.get("/api/me").json() == {"user": None, "providers": ["kakao"]}
    client.post("/api/trade", json={"code": "005930", "side": "buy", "qty": 3})
    callback(client, "new")
    me = client.get("/api/me").json()["user"]
    assert me == {"nickname": "캐피", "provider": "kakao"}
    p = client.get("/api/portfolio").json()
    assert p["holdings"][0]["qty"] == 3  # 손님일 때 산 주식이 그대로

    other = TestClient(main.app)  # 다른 기기: 처음엔 손님 계좌
    assert other.get("/api/portfolio").json()["holdings"] == []
    callback(other, "1")  # 같은 카카오 계정으로 로그인
    assert other.get("/api/portfolio").json()["holdings"][0]["qty"] == 3

    other.post("/auth/logout")
    assert other.get("/api/me").json()["user"] is None
    assert other.get("/api/portfolio").json()["holdings"] == []


def test_second_member_gets_own_account(client):
    callback(client, "new")
    client.post("/api/trade", json={"code": "005930", "side": "buy", "qty": 2})
    # 같은 기기에서 다른 사람이 가입하면 (로그아웃 안 하고) 내 계좌를 가져가지 않아요
    FakeKakao.user_id = 999
    callback(client, "new")
    assert client.get("/api/portfolio").json()["holdings"] == []


def test_delete_me_removes_everything(client):
    callback(client, "new")
    client.post("/api/trade", json={"code": "005930", "side": "buy", "qty": 1})
    assert client.delete("/api/me").json() == {"ok": True}
    assert client.get("/api/me").json()["user"] is None
    callback(client, "new")  # 다시 가입하면 새 회원 (기록 없음)
    assert client.get("/api/portfolio").json()["holdings"] == []
    assert TestClient(main.app).delete("/api/me").status_code == 401
