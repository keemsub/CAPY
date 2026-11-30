"""종목 뉴스 제목 (네이버 증권, 키 필요 없음).

구름이가 "왜 올랐어?"에 답할 때 근거로 써요. 못 가져오면 뉴스 없이 답해요.
"""

from __future__ import annotations

import html
import logging
import re
import time

import httpx

from app.market import NAVER_US_CODES, SECTOR_OF

log = logging.getLogger(__name__)


def collect_titles(payload: object, limit: int = 5) -> list[str]:
    """응답 모양이 조금 바뀌어도 'title'이 든 항목을 찾아 제목만 모아요."""
    found: list[tuple[str, str]] = []

    def walk(node: object) -> None:
        if isinstance(node, dict):
            title = node.get("title") or node.get("tit")
            if isinstance(title, str) and title.strip():
                when = str(node.get("datetime") or node.get("dt") or node.get("date") or "")
                office = node.get("officeName") or node.get("ohnm") or ""
                text = clean(title) + (f" ({office})" if office else "")
                found.append((when, text))
                return
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(payload)
    out: list[str] = []
    for _, text in sorted(found, key=lambda x: x[0], reverse=True):
        if text not in out:
            out.append(text)
    return out[:limit]


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", text))).strip()


class News:
    CACHE_SECONDS = 600

    def __init__(self, client: httpx.Client | None = None, enabled: bool = True) -> None:
        self.client = client or httpx.Client(
            timeout=3.0, headers={"User-Agent": "Mozilla/5.0 (market-weather)"}
        )
        self.enabled = enabled
        self._cache: dict[str, tuple[float, list[str]]] = {}

    def _urls(self, code: str) -> list[str]:
        if SECTOR_OF[code].market == "KR":
            return [f"https://m.stock.naver.com/api/news/stock/{code}?pageSize=5&page=1"]
        reuters = NAVER_US_CODES.get(code, f"{code}.O")
        return [
            f"https://api.stock.naver.com/news/worldStock/{reuters}?pageSize=5&page=1",
            f"https://m.stock.naver.com/api/news/worldStock/{reuters}?pageSize=5&page=1",
        ]

    def titles(self, code: str) -> list[str]:
        if not self.enabled or code not in SECTOR_OF:
            return []
        hit = self._cache.get(code)
        if hit and time.monotonic() - hit[0] < self.CACHE_SECONDS:
            return hit[1]
        titles: list[str] = []
        for url in self._urls(code):
            try:
                r = self.client.get(url)
                if r.status_code == 200:
                    titles = collect_titles(r.json())
                    if titles:
                        break
            except Exception as e:
                log.info("뉴스 %s 실패: %s", code, e)
        self._cache[code] = (time.monotonic(), titles)
        return titles
