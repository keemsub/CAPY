"""종목 주가 그래프용 과거 시세 (최근 1개월 ~ 5년).

출처를 차례로 시도하고, 모두 안 되면 연습용 그래프를 만들어요.
- 국내: 네이버 차트(fchart) → 네이버 증권 차트 API
- 미국: 네이버 해외주식 차트 API → 야후 파이낸스
"""

from __future__ import annotations

import logging
import math
import re
import time
from collections.abc import Callable
from datetime import date, datetime, timedelta
from datetime import time as dtime
from zoneinfo import ZoneInfo

import httpx

from app.market import KST, NAVER_US_CODES, SECTOR_OF, DemoQuotes, Quote, _num, _other_exchange

log = logging.getLogger(__name__)

# 기간: (화면 이름, 며칠, 봉 단위)
RANGES: dict[str, tuple[str, int, str]] = {
    "1d": ("오늘", 4, "minute"),  # 오늘(가장 최근) 장, 분 단위
    "1m": ("1개월", 31, "day"),
    "3m": ("3개월", 92, "day"),
    "1y": ("1년", 366, "day"),
    "5y": ("5년", 365 * 5 + 2, "week"),
}
Point = tuple[str, float]  # ("2024-01-02", 종가) / 오늘 그래프는 ("2024-01-02 09:05", 가격)

# 장 시간 (그 나라 시각). 미국은 서머타임을 zoneinfo가 알아서 계산해요.
SESSIONS = {
    "KR": (ZoneInfo("Asia/Seoul"), dtime(9, 0), dtime(15, 30)),
    "US": (ZoneInfo("America/New_York"), dtime(9, 30), dtime(16, 0)),
}


def _iso(yyyymmdd: str) -> str:
    d = re.sub(r"\D", "", yyyymmdd)[:8]
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}"


def parse_fchart(xml: str) -> list[Point]:
    """네이버 fchart 응답: <item data="20240102|시가|고가|저가|종가|거래량" />"""
    out = []
    for row in re.findall(r'data="([^"]+)"', xml):
        parts = row.split("|")
        if len(parts) >= 5 and _num(parts[4]) > 0:
            out.append((_iso(parts[0]), _num(parts[4])))
    return out


def parse_fchart_minute(xml: str) -> list[Point]:
    """fchart 분봉: <item data="202401020901|null|null|null|79600|1714" />"""
    out = []
    for row in re.findall(r'data="([^"]+)"', xml):
        parts = row.split("|")
        stamp = re.sub(r"\D", "", parts[0])
        if len(parts) >= 5 and len(stamp) >= 12 and _num(parts[4]) > 0:
            t = f"{stamp[:4]}-{stamp[4:6]}-{stamp[6:8]} {stamp[8:10]}:{stamp[10:12]}"
            out.append((t, _num(parts[4])))
    return out


def parse_yahoo_intraday(payload: dict) -> list[Point]:
    res = payload["chart"]["result"][0]
    closes = res["indicators"]["quote"][0]["close"]
    out = []
    for ts, c in zip(res.get("timestamp") or [], closes, strict=False):
        if c:
            out.append((datetime.fromtimestamp(ts, KST).strftime("%Y-%m-%d %H:%M"), float(c)))
    return out


def last_session(points: list[Point]) -> list[Point]:
    """분봉에서 가장 최근 장 하나만 (3시간 넘게 비면 다른 장으로 봐요)."""
    pts = sorted(points)
    if not pts:
        return pts
    start = 0
    for i in range(1, len(pts)):
        gap = _dt(pts[i][0]) - _dt(pts[i - 1][0])
        if gap > timedelta(hours=3):
            start = i
    return pts[start:]


def _dt(t: str) -> datetime:
    return datetime.strptime(t, "%Y-%m-%d %H:%M").replace(tzinfo=KST)


def parse_naver_chart(payload: object) -> list[Point]:
    """네이버 증권 차트 API: [{localDate: '20240102', closePrice: 123.4, ...}, ...]"""
    rows = payload if isinstance(payload, list) else []
    if isinstance(payload, dict):
        for key in ("priceInfos", "result", "datas", "items"):
            if isinstance(payload.get(key), list):
                rows = payload[key]
                break
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        day = str(r.get("localDate") or r.get("localTradedAt") or r.get("date") or "")
        close = _num(r.get("closePrice") or r.get("close"))
        if len(re.sub(r"\D", "", day)) >= 8 and close > 0:
            out.append((_iso(day), close))
    return out


def parse_yahoo_history(payload: dict) -> list[Point]:
    res = payload["chart"]["result"][0]
    closes = res["indicators"]["quote"][0]["close"]
    out = []
    for ts, c in zip(res.get("timestamp") or [], closes, strict=False):
        if c:
            out.append((datetime.fromtimestamp(ts, KST).date().isoformat(), round(float(c), 4)))
    return out


class History:
    """과거 시세 가져오기 + 10분 캐시."""

    CACHE_SECONDS = 600

    def __init__(self, client: httpx.Client | None = None, enabled: bool = True) -> None:
        self.client = client or httpx.Client(
            timeout=8.0, headers={"User-Agent": "Mozilla/5.0 (market-weather)"}
        )
        self.enabled = enabled
        self._cache: dict[tuple[str, str], tuple[float, str, list[Point]]] = {}

    # --- 출처별 ---------------------------------------------------------
    def _fchart(self, code: str, rng: str) -> list[Point]:
        _, days, unit = RANGES[rng]
        count = days // 7 + 2 if unit == "week" else int(days * 5 / 7) + 3
        r = self.client.get(
            "https://fchart.stock.naver.com/sise.nhn",
            params={"symbol": code, "timeframe": unit, "count": count, "requestType": 0},
        )
        r.raise_for_status()
        return parse_fchart(r.text)

    def _naver_api(self, kind: str, item: str, rng: str) -> list[Point]:
        _, days, unit = RANGES[rng]
        end = datetime.now(KST)
        start = end - timedelta(days=days)
        r = self.client.get(
            f"https://api.stock.naver.com/chart/{kind}/item/{item}/{unit}",
            params={
                "startDateTime": start.strftime("%Y%m%d") + "0000",
                "endDateTime": end.strftime("%Y%m%d") + "2359",
            },
        )
        r.raise_for_status()
        return parse_naver_chart(r.json())

    def _naver_us(self, code: str, rng: str) -> list[Point]:
        reuters = NAVER_US_CODES.get(code, f"{code}.O")
        try:
            pts = self._naver_api("foreign", reuters, rng)
        except httpx.HTTPError:
            pts = []
        return pts or self._naver_api("foreign", _other_exchange(reuters), rng)

    def _yahoo(self, code: str, rng: str) -> list[Point]:
        yr = {"1m": "1mo", "3m": "3mo", "1y": "1y", "5y": "5y"}[rng]
        r = self.client.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{code}",
            params={"range": yr, "interval": "1wk" if rng == "5y" else "1d"},
        )
        r.raise_for_status()
        return parse_yahoo_history(r.json())

    def _sources(self, code: str) -> list[tuple[str, Callable[[str, str], list[Point]]]]:
        if SECTOR_OF[code].market == "KR":
            return [
                ("naver", self._fchart),
                ("naver", lambda c, r: self._naver_api("domestic", c, r)),
            ]
        return [("naver", self._naver_us), ("yahoo", self._yahoo)]

    # --- 공개 -----------------------------------------------------------
    def get(self, code: str, rng: str, live: Quote | None = None) -> dict:
        if rng not in RANGES:
            rng = "1y"
        key = (code, rng)
        ttl = 60 if rng == "1d" else self.CACHE_SECONDS  # 오늘 그래프는 1분마다 새로
        hit = self._cache.get(key)
        if hit and time.monotonic() - hit[0] < ttl:
            source, points = hit[1], hit[2]
        else:
            fetch = self._fetch_intraday if rng == "1d" else self._fetch
            source, points = fetch(code, rng, live)
            self._cache[key] = (time.monotonic(), source, points)
        points = live_intraday(points, live) if rng == "1d" else with_live(points, live)
        return {
            "code": code,
            "range": rng,
            "label": RANGES[rng][0],
            "source": source,
            "currency": "USD" if SECTOR_OF[code].market == "US" else "KRW",
            "points": [{"t": t, "c": c} for t, c in points],
            # 전일 종가: 오늘 그래프의 기준선
            "prev_close": round(live.price - live.change, 4) if live else None,
            **(session_of(code, points) if rng == "1d" else {}),
        }

    def _fetch_intraday(self, code: str, rng: str, live: Quote | None) -> tuple[str, list[Point]]:
        if self.enabled:
            if SECTOR_OF[code].market == "KR":
                sources = [("naver", self._fchart_minute)]
            else:
                sources = [("yahoo", self._yahoo_intraday)]
            for name, fn in sources:
                try:
                    pts = last_session(fn(code))
                    if len(pts) >= 2:
                        return name, pts
                except Exception as e:
                    log.info("오늘 시세 %s %s 실패: %s", name, code, e)
        return "demo", demo_intraday(code, live)

    def _fchart_minute(self, code: str) -> list[Point]:
        r = self.client.get(
            "https://fchart.stock.naver.com/sise.nhn",
            params={"symbol": code, "timeframe": "minute", "count": 420, "requestType": 0},
        )
        r.raise_for_status()
        return parse_fchart_minute(r.text)

    def _yahoo_intraday(self, code: str) -> list[Point]:
        r = self.client.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{code}",
            params={"range": "1d", "interval": "2m"},
        )
        r.raise_for_status()
        return parse_yahoo_intraday(r.json())

    def _fetch(self, code: str, rng: str, live: Quote | None) -> tuple[str, list[Point]]:
        if self.enabled:
            cutoff = (date.today() - timedelta(days=RANGES[rng][1])).isoformat()
            for name, fn in self._sources(code):
                try:
                    pts = sorted(p for p in fn(code, rng) if p[0] >= cutoff)
                    if len(pts) >= 5:
                        return name, pts
                except Exception as e:
                    log.info("과거 시세 %s %s 실패: %s", name, code, e)
        return "demo", demo_history(code, rng, live.price if live else None)


def with_live(points: list[Point], live: Quote | None) -> list[Point]:
    """그래프 끝을 지금 시세로 맞춰요 (1분마다 바뀌는 현재가)."""
    if not points or not live or live.price <= 0:
        return points
    today = datetime.now(KST).date().isoformat()
    if points[-1][0] >= today:
        return [*points[:-1], (points[-1][0], live.price)]
    if abs(points[-1][1] - live.price) > 1e-9:
        return [*points, (today, live.price)]
    return points


def demo_history(code: str, rng: str, end_price: float | None) -> list[Point]:
    """연습용 그래프: 종목마다 늘 같은 모양의 무작위 걸음, 끝은 지금 가격."""
    from app.market import STOCKS

    _, days, unit = RANGES[rng]
    step = 7 if unit == "week" else 1
    rng_ = DemoQuotes._rng("history", code)
    today = datetime.now(KST).date()
    # 5년 전부터 하루씩 같은 걸음을 만들어 두고, 기간만큼 잘라 써요 (기간을 바꿔도 모양이 같아요).
    walk = [0.0]
    for _ in range(365 * 5 + 2):
        walk.append(walk[-1] + rng_.gauss(-0.0003, 0.018))
    end = end_price or STOCKS[code].base_price
    pts = []
    for back in range(days, -1, -step):
        d = today - timedelta(days=back)
        if d.weekday() >= 5 and unit == "day":
            continue
        pts.append((d.isoformat(), round(end * math.exp(walk[back] - walk[0]), 2)))
    return pts


def session_window(market: str, now: datetime | None = None) -> tuple[datetime, datetime]:
    """가장 최근 장의 (시작, 끝) — 지금 장중이면 끝은 지금. 한국 시각으로 돌려줘요."""
    tz, open_t, close_t = SESSIONS[market]
    local = (now or datetime.now(KST)).astimezone(tz)
    day = local.date()
    while True:
        start = datetime.combine(day, open_t, tz)
        if day.weekday() < 5 and start <= local:
            end = min(local, datetime.combine(day, close_t, tz))
            return start.astimezone(KST), end.astimezone(KST)
        day -= timedelta(days=1)


def live_intraday(points: list[Point], live: Quote | None) -> list[Point]:
    """장중이면 그래프 끝에 지금 가격을 붙여요 (1분마다 한 칸씩 자라요)."""
    if not points or not live or live.price <= 0:
        return points
    now = datetime.now(KST)
    last = _dt(points[-1][0])
    if now - last > timedelta(minutes=20):  # 장이 끝났으면 그대로
        return points
    stamp = now.strftime("%Y-%m-%d %H:%M")
    if stamp == points[-1][0]:
        return [*points[:-1], (stamp, live.price)]
    return [*points, (stamp, live.price)]


def demo_intraday(code: str, live: Quote | None, now: datetime | None = None) -> list[Point]:
    """연습용 오늘 그래프: 전일 종가에서 출발해 지금 가격에 닿는 5분 간격 선."""
    from app.market import STOCKS

    start, end = session_window(SECTOR_OF[code].market, now)
    price = live.price if live else STOCKS[code].base_price
    prev = price - live.change if live else price
    steps = max(1, int((end - start).total_seconds() // 300))
    rnd = DemoQuotes._rng("intraday", code, start.date().isoformat())
    walk = [0.0]
    for _ in range(steps):
        walk.append(walk[-1] + rnd.gauss(0, 0.002))
    pts = []
    for i in range(steps + 1):
        frac = i / steps
        drift = walk[i] - walk[-1] * frac  # 끝이 정확히 지금 가격이 되게
        value = (prev + (price - prev) * frac) * math.exp(drift)
        t = (start + timedelta(minutes=5 * i)).strftime("%Y-%m-%d %H:%M")
        pts.append((t, round(value, 2)))
    return pts


def session_of(code: str, points: list[Point]) -> dict:
    """오늘 그래프의 가로축: 장 시작 ~ 장 마감 (한국 시각)."""
    if not points:
        return {}
    tz, open_t, close_t = SESSIONS[SECTOR_OF[code].market]
    start, _ = session_window(SECTOR_OF[code].market, _dt(points[0][0]) + timedelta(minutes=1))
    length = datetime.combine(date.today(), close_t) - datetime.combine(date.today(), open_t)
    fmt = "%Y-%m-%d %H:%M"
    return {"open": start.strftime(fmt), "close": (start + length).strftime(fmt)}
