"""데이터베이스: 익명 계정(Account)과 매매 기록(Trade).

내 컴퓨터에서는 SQLite 파일, 배포할 땐 DATABASE_URL(Postgres, 예: Neon 무료)을 써요.
처음 실행할 때 표가 없으면 자동으로 만들어요.
"""

import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from functools import lru_cache

from sqlalchemy import (
    BigInteger,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    inspect,
    text,
)
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def _now() -> datetime:
    return datetime.now(UTC)


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    cash: Mapped[float] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(default=_now)
    # 이번 모의투자를 시작한 금액과 시각 (새로 시작할 때마다 바뀌어요)
    start_cash: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(nullable=True)


class User(Base):
    """카카오·구글로 가입한 회원. 모의투자 계좌(Account) 하나와 이어져 있어요."""

    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("provider", "provider_user_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    provider: Mapped[str] = mapped_column(String(20))  # kakao / google
    provider_user_id: Mapped[str] = mapped_column(String(100))
    nickname: Mapped[str] = mapped_column(String(100), default="")
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(default=_now)


class Trade(Base):
    __tablename__ = "trades"

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), index=True)
    code: Mapped[str] = mapped_column(String(12))
    name: Mapped[str] = mapped_column(String(60))
    side: Mapped[str] = mapped_column(String(4))  # buy / sell
    qty: Mapped[int] = mapped_column()
    price: Mapped[float] = mapped_column()
    change_pct: Mapped[float] = mapped_column(default=0)  # 매매 순간의 그날 등락률
    coach: Mapped[str] = mapped_column(Text, default="")
    coach_source: Mapped[str] = mapped_column(String(20), default="")
    created_at: Mapped[datetime] = mapped_column(default=_now)


def normalize_url(url: str) -> str:
    # Neon·Supabase가 주는 postgres:// 주소를 SQLAlchemy가 쓰는 형식으로 바꿔요.
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix) :]
    return url


_engine_lock = threading.Lock()


@lru_cache
def _make_engine() -> Engine:
    url = normalize_url(get_settings().database_url)
    kwargs = (
        {"connect_args": {"check_same_thread": False}}
        if url.startswith("sqlite")
        else {"pool_pre_ping": True}
    )
    engine = create_engine(url, **kwargs)
    Base.metadata.create_all(engine)
    _add_missing_columns(engine)
    return engine


def get_engine() -> Engine:
    # 첫 요청 몇 개가 동시에 들어와도 표를 한 번만 만들도록 줄을 세워요.
    with _engine_lock:
        return _make_engine()


get_engine.cache_clear = _make_engine.cache_clear  # 테스트에서 DB를 새로 만들 때 써요


def _add_missing_columns(engine: Engine) -> None:
    """예전에 만든 표에 새 칸이 없으면 붙여요 (기존 기록은 그대로)."""
    have = {c["name"] for c in inspect(engine).get_columns("accounts")}
    new = {"start_cash": "BIGINT", "started_at": "TIMESTAMP"}  # created_at과 같은 형식
    with engine.begin() as conn:
        for name, sql_type in new.items():
            if name not in have:
                conn.execute(text(f"ALTER TABLE accounts ADD COLUMN {name} {sql_type}"))


@lru_cache
def _sessionmaker() -> sessionmaker:
    return sessionmaker(bind=get_engine(), expire_on_commit=False)


def get_db() -> Iterator[Session]:
    with _sessionmaker()() as db:
        yield db
