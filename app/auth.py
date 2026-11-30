"""카카오·구글 간편 로그인(회원가입).

흐름: /auth/kakao/login → 카카오 로그인 화면 → /auth/kakao/callback
     → 회원 찾기, 없으면 만들기(= 회원가입) → 그 회원의 모의투자 계좌로 쿠키를 바꿔요.

- 처음 가입하면: 로그인 전에 쓰던 모의투자 계좌를 그대로 내 계정에 이어 붙여요.
- 이미 가입한 회원이면: 그 회원의 계좌로 돌아가요 (다른 기기에서도 같은 계좌).
"""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Any

from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import Account, Trade, User, get_db

router = APIRouter()
DB = Annotated[Session, Depends(get_db)]


@lru_cache
def get_oauth() -> OAuth:
    settings = get_settings()
    oauth = OAuth()
    if settings.kakao_client_id:
        oauth.register(
            "kakao",
            client_id=settings.kakao_client_id,
            client_secret=settings.kakao_client_secret or None,
            authorize_url="https://kauth.kakao.com/oauth/authorize",
            access_token_url="https://kauth.kakao.com/oauth/token",
            api_base_url="https://kapi.kakao.com/",
            client_kwargs={
                "token_endpoint_auth_method": (
                    "client_secret_post" if settings.kakao_client_secret else "none"
                )
            },
        )
    if settings.google_client_id and settings.google_client_secret:
        oauth.register(
            "google",
            client_id=settings.google_client_id,
            client_secret=settings.google_client_secret,
            server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
            client_kwargs={"scope": "openid profile"},
        )
    return oauth


def _client(oauth: OAuth, provider: str):
    client = oauth.create_client(provider) if provider in ("kakao", "google") else None
    if client is None:
        raise HTTPException(status_code=404, detail="지원하지 않는 로그인이에요.")
    return client


@router.get("/auth/{provider}/login")
async def login(provider: str, request: Request, oauth: Annotated[OAuth, Depends(get_oauth)]):
    client = _client(oauth, provider)
    redirect_uri = str(request.url_for("auth_callback", provider=provider))
    return await client.authorize_redirect(request, redirect_uri)


@router.get("/auth/{provider}/callback", name="auth_callback")
async def callback(
    provider: str, request: Request, oauth: Annotated[OAuth, Depends(get_oauth)], db: DB
):
    client = _client(oauth, provider)
    try:
        token = await client.authorize_access_token(request)
        provider_user_id, nickname = await fetch_profile(provider, client, token)
    except (OAuthError, KeyError, ValueError):
        return RedirectResponse("/?login=fail", status_code=303)
    user, is_new = sign_in(db, request.session, provider, provider_user_id, nickname)
    return RedirectResponse(f"/?login={'new' if is_new else '1'}", status_code=303)


async def fetch_profile(provider: str, client: Any, token: dict[str, Any]) -> tuple[str, str]:
    if provider == "google":
        info = token.get("userinfo") or await client.userinfo(token=token)
        return str(info["sub"]), info.get("name") or info.get("given_name") or ""
    response = await client.get("v2/user/me", token=token)
    data = response.json()
    profile = data.get("kakao_account", {}).get("profile", {})
    nickname = profile.get("nickname") or data.get("properties", {}).get("nickname") or ""
    return str(data["id"]), nickname


def sign_in(
    db: Session, session: dict, provider: str, provider_user_id: str, nickname: str
) -> tuple[User, bool]:
    """회원을 찾거나 만들고(가입), 쿠키를 그 회원의 계좌로 바꿔요. (회원, 새로 가입했나)"""
    user = (
        db.query(User)
        .filter(User.provider == provider, User.provider_user_id == provider_user_id)
        .one_or_none()
    )
    is_new = user is None
    if user is None:
        # 로그인 전에 쓰던 계좌가 아직 아무 회원 것도 아니면 그대로 이어 받아요.
        guest_id = session.get("account_id")
        guest = db.get(Account, guest_id) if guest_id else None
        taken = guest and db.query(User).filter(User.account_id == guest.id).first()
        if guest is None or taken:
            start = get_settings().starting_cash
            guest = Account(cash=start, start_cash=start)
            db.add(guest)
            db.flush()
        user = User(
            provider=provider,
            provider_user_id=provider_user_id,
            nickname=nickname[:100],
            account_id=guest.id,
        )
        db.add(user)
    elif nickname and user.nickname != nickname:
        user.nickname = nickname[:100]
    db.commit()
    session["uid"] = user.id
    session["account_id"] = user.account_id
    return user, is_new


def current_user(request: Request, db: DB) -> User | None:
    uid = request.session.get("uid")
    return db.get(User, uid) if uid else None


@router.get("/api/me")
def me(request: Request, db: DB):
    user = current_user(request, db)
    return {
        "user": {"nickname": user.nickname, "provider": user.provider} if user else None,
        "providers": get_settings().login_providers(),
    }


@router.post("/auth/logout")
def logout(request: Request):
    """로그아웃: 이 기기에서는 손님 계좌로 새로 시작해요. 회원 계좌는 그대로 남아요."""
    request.session.clear()
    return {"ok": True}


@router.delete("/api/me")
def delete_me(request: Request, db: DB):
    """회원 탈퇴: 회원 정보와 모의투자 기록을 바로 모두 지워요."""
    user = current_user(request, db)
    if user is None:
        raise HTTPException(status_code=401, detail="로그인이 필요해요.")
    account_id = user.account_id
    db.delete(user)
    db.query(Trade).filter(Trade.account_id == account_id).delete()
    db.query(Account).filter(Account.id == account_id).delete()
    db.commit()
    request.session.clear()
    return {"ok": True}
