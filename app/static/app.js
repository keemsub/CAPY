// 캐피 모의투자 — 화면 동작
const $ = (s) => document.querySelector(s);
const won = (n) => Math.round(n).toLocaleString("ko-KR");
const sign = (n) => (n > 0 ? "+" : "") + n.toFixed(2);
const tone = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");
const TONE_COLOR = {
  hot: "#ff9a3c", sunny: "#3d9be9", partly: "#7cc0f0", cloudy: "#a3b1c2",
  shower: "#7f93ad", rain: "#4f6280", storm: "#2b3449",
};

const state = { weathers: {}, market: "KR", portfolio: null, order: null, side: "buy", found: {}, range: "1d" };
try { if (localStorage.getItem("mkt") === "US") state.market = "US"; } catch (e) {}
const usd = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const px = (q) => (q.currency === "USD" ? usd(q.price) : `${won(q.price)}원`);

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || "잠시 뒤 다시 시도해 주세요.");
  return data;
}

// ---------- 하늘 연출 ----------
function paintSky(key) {
  const sky = $("#sky");
  sky.dataset.weather = key;
  const fx = sky.querySelector(".sky-fx");
  fx.innerHTML = "";
  const add = (cls, style) => {
    const el = document.createElement("div");
    el.className = cls;
    Object.assign(el.style, style);
    fx.appendChild(el);
  };
  if (["hot", "sunny", "partly"].includes(key)) add("sun", {});
  const clouds = { hot: 0, sunny: 1, partly: 3, cloudy: 5, shower: 4, rain: 5, storm: 6 }[key] || 0;
  for (let i = 0; i < clouds; i++) {
    add("cloud", {
      top: `${10 + Math.random() * 45}%`,
      animationDuration: `${28 + Math.random() * 30}s`,
      animationDelay: `${-Math.random() * 50}s`,
      transform: `scale(${0.6 + Math.random() * 0.7})`,
    });
  }
  const drops = { shower: 25, rain: 60, storm: 90 }[key] || 0;
  for (let i = 0; i < drops; i++) {
    add("drop", {
      left: `${Math.random() * 110}%`,
      animationDuration: `${0.6 + Math.random() * 0.6}s`,
      animationDelay: `${-Math.random() * 2}s`,
      opacity: 0.4 + Math.random() * 0.6,
    });
  }
  if (key === "storm") add("flash", {});
}

// ---------- 날씨 화면 ----------
async function loadWeather(m = state.market) {
  try {
    const w = await api(`/api/weather?m=${m}`);
    state.weathers[m] = w;
    if (m === state.market) renderWeather(w);
    if (state.portfolio) renderWallet();
  } catch (e) {
    if (m === state.market) $("#updated").textContent = "날씨를 못 불러왔어요";
  }
}

function setMarket(m) {
  state.market = m;
  try { localStorage.setItem("mkt", m); } catch (e) {}
  $("#mkt-title").textContent = m === "US" ? "🇺🇸 해외 시세 · 미국" : "🇰🇷 국내 시세";
  if (state.weathers[m]) renderWeather(state.weathers[m]);
  loadWeather(m);
}

function renderWeather(w) {
  const main = w.indices[0];
  if (main) {
    paintSky(main.weather.key);
    $("#hero").innerHTML = `
      <div class="hero-emoji">${main.weather.emoji}</div>
      <div class="hero-text">
        <div class="hero-title">오늘 ${main.name} 하늘</div>
        <div class="hero-big">${main.weather.label}</div>
        <div class="hero-line">${main.weather.line}</div>
      </div>`;
  }
  $("#indices").style.gridTemplateColumns = `repeat(${w.indices.length}, 1fr)`;
  $("#indices").innerHTML = w.indices.map((i) => `
    <div class="index-card">
      <div class="nm"><span>${i.name}</span><span>${i.weather.emoji}</span></div>
      <div class="px">${i.price.toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      <div class="ch ${tone(i.change_pct)}">${w.indices.length > 2 ? "" : Math.abs(i.change).toFixed(2) + " "}(${sign(i.change_pct)}%)</div>
    </div>`).join("");
  const t = new Date(w.updated_at);
  $("#updated").textContent = `${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")} 기준${w.source === "demo" ? " · 연습용" : ""}`;
  $("#demo-banner").classList.toggle("hidden", w.source !== "demo");

  $("#sectors").innerHTML = w.sectors.map((s) => `
    <button class="tile" data-sector="${s.id}" style="--tone:${TONE_COLOR[s.weather.key]}">
      <div class="row1"><span class="sec">${s.icon} ${s.name}</span><span class="wx">${s.weather.emoji}</span></div>
      <div class="label">${s.weather.label}</div>
      <div class="meta"><b class="${tone(s.change_pct)}">${sign(s.change_pct)}%</b><span>강수확률 ${s.rain_chance}%</span></div>
    </button>`).join("");
  $("#legend").innerHTML = "☀️ 쨍쨍 · 🌤️ 맑음 · ⛅ 구름 조금 · ☁️ 흐림 · 🌦️ 소나기 · 🌧️ 비 · ⛈️ 천둥번개<br>강수확률 = 그 업종에서 오늘 내린 종목 비율";
  $("#fx-note").innerHTML = w.market === "US"
    ? `환율 1달러 = ${won(w.fx.usdkrw)}원${w.fx.source === "demo" ? " (연습용)" : ""} · 모의투자 계좌는 원화로 계산해요<br>미국 장은 한국 시간 밤 11:30 ~ 새벽 6시 (서머타임엔 1시간 빨라요)`
    : "국내 장은 오전 9시 ~ 오후 3시 30분이에요";
  if (state.openSector) renderSector(state.openSector);
}

$("#sectors").addEventListener("click", (e) => {
  const tile = e.target.closest(".tile");
  if (!tile) return;
  state.openSector = tile.dataset.sector;
  renderSector(state.openSector);
  $("#sector-sheet").classList.remove("hidden");
});

function renderSector(id) {
  const s = state.weathers[state.market]?.sectors.find((x) => x.id === id);
  if (!s) return;
  $("#sector-head").innerHTML = `
    <div class="big">${s.weather.emoji}</div>
    <div><h3>${s.icon} ${s.name} · ${s.weather.label}</h3><p>${s.weather.line}</p></div>`;
  $("#sector-stocks").innerHTML = s.stocks.map((q) => `
    <button class="item" data-code="${q.code}">
      <div class="ic">${q.weather.emoji}</div>
      <div class="main"><div class="t1">${q.name}</div><div class="t2">${q.code}</div></div>
      <div class="right">
        <div class="p1">${px(q)}</div>
        <div class="p2 ${tone(q.change_pct)}">${sign(q.change_pct)}%</div>
        ${q.currency === "USD" ? `<div class="krw">≈ ${won(q.price_krw)}원</div>` : ""}
      </div>
    </button>`).join("");
}

$("#sector-stocks").addEventListener("click", (e) => {
  const it = e.target.closest(".item");
  if (it) openOrder(it.dataset.code, "buy");
});

// ---------- 주문 ----------
function findQuote(code) {
  for (const w of [state.weathers[state.market], ...Object.values(state.weathers)]) {
    if (!w) continue;
    for (const s of w.sectors) {
      const q = s.stocks.find((x) => x.code === code);
      if (q) return q;
    }
  }
  return state.found[code] || null;
}
const held = (code) => state.portfolio?.holdings.find((h) => h.code === code);

function openOrder(code, side) {
  const q = findQuote(code);
  if (!q) return;
  state.order = q;
  setSide(side);
  $("#qty").value = 1;
  $("#order-error").textContent = "";
  $("#order-sheet").classList.remove("hidden");
  $("#chart").innerHTML = `<div class="msg">그래프를 불러오는 중…</div>`;
  $("#chart-foot").innerHTML = "";
  loadChart();
}

function setSide(side) {
  state.side = side;
  document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.side === side));
  $("#order-btn").classList.toggle("sell", side === "sell");
  renderOrder();
}

function maxQty() {
  const q = state.order;
  if (!q) return 0;
  if (state.side === "buy") return Math.floor((state.portfolio?.cash || 0) / (q.price_krw * 1.00015));
  return held(q.code)?.qty || 0;
}

function renderOrder() {
  const q = state.order;
  if (!q) return;
  const h = held(q.code);
  $("#order-head").innerHTML = `
    <h3>${q.weather.emoji} ${q.name}</h3>
    <div class="px">${px(q)} <span class="${tone(q.change_pct)}" style="font-size:15px">${sign(q.change_pct)}%</span></div>
    ${q.currency === "USD" ? `<div class="hold">1주 ≈ ${won(q.price_krw)}원 (환율 적용)</div>` : ""}
    <div class="hold">${h ? `보유 ${won(h.qty)}주 · 평균 ${won(h.avg_price)}원` : "아직 갖고 있지 않아요"}</div>`;
  const qty = Math.max(0, parseInt($("#qty").value || "0", 10));
  const amount = qty * q.price_krw;
  $("#order-info").innerHTML = `
    주문 금액 <b>${won(amount)}원</b><br>
    ${state.side === "buy" ? `내 현금 <b>${won(state.portfolio?.cash || 0)}원</b>` : `팔 수 있는 수량 <b>${won(h?.qty || 0)}주</b>`}
    · 최대 <b>${won(maxQty())}주</b>`;
  $("#order-btn").textContent = `${won(qty)}주 ${state.side === "buy" ? "사기" : "팔기"}`;
}

document.querySelectorAll(".seg-btn").forEach((b) => b.addEventListener("click", () => setSide(b.dataset.side)));
document.querySelectorAll(".qty-btn").forEach((b) => b.addEventListener("click", () => {
  const v = Math.max(1, (parseInt($("#qty").value || "0", 10) || 0) + parseInt(b.dataset.d, 10));
  $("#qty").value = v;
  renderOrder();
}));
$("#quick-row").addEventListener("click", (e) => {
  const f = e.target.dataset.frac;
  if (!f) return;
  $("#qty").value = Math.max(1, Math.floor(maxQty() * parseFloat(f)));
  renderOrder();
});
$("#qty").addEventListener("input", renderOrder);

$("#order-btn").addEventListener("click", async () => {
  const qty = parseInt($("#qty").value || "0", 10);
  const btn = $("#order-btn");
  btn.disabled = true;
  $("#order-error").textContent = "";
  showCoach(null);
  try {
    const r = await api("/api/trade", {
      method: "POST",
      body: JSON.stringify({ code: state.order.code, side: state.side, qty }),
    });
    state.portfolio = r.portfolio;
    renderWallet();
    closeSheets();
    showCoach(r.coach);
    upgradeCoach(r.trade.id);
  } catch (e) {
    $("#order-error").textContent = e.message;
    hideCoach();
  } finally {
    btn.disabled = false;
  }
});

// ---------- 주가 그래프 ----------
async function loadChart() {
  const q = state.order;
  if (!q) return;
  const code = q.code, range = state.range;
  document.querySelectorAll("#chart-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.r === range));
  try {
    const h = await api(`/api/history/${code}?range=${range}`);
    if (state.order?.code === code && state.range === range) drawChart(h);
  } catch (e) {
    $("#chart").innerHTML = `<div class="msg">그래프를 못 불러왔어요</div>`;
  }
}
$("#chart-tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  state.range = b.dataset.r;
  loadChart();
});

function drawChart(h) {
  const pts = h.points;
  const box = $("#chart");
  if (pts.length < 2) { box.innerHTML = `<div class="msg">그래프 자료가 없어요</div>`; return; }
  const today = h.range === "1d";
  const q = state.order;
  const W = 600, H = 180, pad = 12;
  const cs = pts.map((p) => p.c);
  // 내 평균 단가 (미국 종목은 지금 환율로 달러 환산)
  const mine = held(h.code);
  const fxNow = q && q.currency === "USD" && q.price ? q.price_krw / q.price : 1;
  const avg = mine ? mine.avg_price / fxNow : null;
  const base = today && h.prev_close ? h.prev_close : cs[0];
  const marks = [...cs, base, ...(avg ? [avg] : [])];
  const lo = Math.min(...marks), hi = Math.max(...marks);
  // 오늘 그래프는 장 시작~마감을 시간으로 나눠서, 아직 안 온 시간은 비워 둬요.
  const ms = (t) => new Date(t.replace(" ", "T") + ":00+09:00").getTime();
  const t0 = today && h.open ? ms(h.open) : 0, t1 = today && h.close ? ms(h.close) : 1;
  const x = (i) => (today && h.open
    ? Math.min(1, Math.max(0, (ms(pts[i].t) - t0) / (t1 - t0)))
    : i / (pts.length - 1)) * W;
  const y = (c) => pad + (hi === lo ? 0.5 : (hi - c) / (hi - lo)) * (H - pad * 2);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.c).toFixed(1)}`).join(" ");
  const last = cs[cs.length - 1];
  const chg = ((last / base) - 1) * 100;
  const up = chg >= 0;
  const color = up ? "var(--up)" : "var(--down)", hex = up ? "#ff5a60" : "#4b8bff";
  const fmt = (c) => (h.currency === "USD" ? usd(c) : `${won(c)}원`);
  const when = (t) => (today ? t.slice(11) : t.replaceAll("-", "."));
  const lastX = x(pts.length - 1);
  const hline = (v, stroke, dash) => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="${stroke}" stroke-dasharray="${dash}" vector-effect="non-scaling-stroke"/>`;
  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${hex}" stop-opacity=".35"/>
        <stop offset="1" stop-color="${hex}" stop-opacity="0"/></linearGradient></defs>
      ${today && h.prev_close ? hline(h.prev_close, "var(--sub)", "2 4") : ""}
      ${avg ? hline(avg, "#ffb020", "6 4") : ""}
      <polygon points="${x(0)},${H} ${line} ${lastX},${H}" fill="url(#cg)"/>
      <polyline points="${line}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
      <line id="cx" x1="0" x2="0" y1="0" y2="${H}" stroke="var(--sub)" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" visibility="hidden"/>
    </svg>
    <span class="lbl" style="top:0">${fmt(hi)}</span>
    <span class="lbl" style="bottom:0">${fmt(lo)}</span>
    ${avg ? `<span class="lbl avg" style="top:${(y(avg) / H) * 100}%">내 평단 ${fmt(avg)}</span>` : ""}
    ${today ? `<div class="live" style="left:${(lastX / W) * 100}%;top:${(y(last) / H) * 100}%;--c:${hex}"></div>` : ""}
    <div class="dot hidden"></div><div class="tip hidden"></div>`;
  const src = h.source === "demo" ? " · 연습용 그래프" : "";
  const range = today
    ? `${h.open ? h.open.slice(11) : when(pts[0].t)} 장 시작 ~ ${when(pts[pts.length - 1].t)}`
    : `${when(pts[0].t)} ~ 지금`;
  let foot = `<span>${range}${src}</span><span>${today ? "전일 대비" : h.label} <b class="${tone(chg)}">${sign(chg)}%</b></span>`;
  if (avg) {
    const my = ((last / avg) - 1) * 100;
    foot += `<span class="avg-note">— 내 평단 ${fmt(avg)}${q?.currency === "USD" ? " (지금 환율로 환산)" : ""} · 지금 가격은 평단보다 <b class="${tone(my)}">${sign(my)}%</b></span>`;
  }
  if (today) foot += `<span class="avg-note">··· 전일 종가 ${fmt(h.prev_close || base)}${today && h.source !== "demo" ? " · 1분마다 새로 그려요" : ""}</span>`;
  $("#chart-foot").innerHTML = foot;

  // 손가락이나 마우스를 올리면 그 시점 가격을 보여줘요.
  const svg = box.querySelector("svg"), dot = box.querySelector(".dot"), tip = box.querySelector(".tip");
  const cx = box.querySelector("#cx");
  const show = (ev) => {
    const r = svg.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * W;
    let i = 0;
    for (let k = 1; k < pts.length; k++) if (Math.abs(x(k) - fx) < Math.abs(x(i) - fx)) i = k;
    const p = pts[i];
    const left = (x(i) / W) * r.width, top = (y(p.c) / H) * r.height;
    dot.style.left = `${left}px`; dot.style.top = `${top}px`;
    tip.style.left = `${Math.min(r.width - 60, Math.max(60, left))}px`;
    tip.textContent = `${when(p.t)} · ${fmt(p.c)}`;
    cx.setAttribute("x1", x(i)); cx.setAttribute("x2", x(i)); cx.setAttribute("visibility", "visible");
    dot.classList.remove("hidden"); tip.classList.remove("hidden");
  };
  const hide = () => { dot.classList.add("hidden"); tip.classList.add("hidden"); cx.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointermove", show);
  svg.addEventListener("pointerdown", show);
  svg.addEventListener("pointerleave", hide);
}

// ---------- 종목 검색 ----------
let searchTimer = null;
$("#search-q").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 200);
});
async function runSearch() {
  const q = $("#search-q").value.trim();
  const box = $("#search-results");
  if (!q) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  try {
    const { results } = await api(`/api/search?q=${encodeURIComponent(q)}`);
    if ($("#search-q").value.trim() !== q) return;
    results.forEach((r) => { state.found[r.code] = r; });
    box.innerHTML = results.length
      ? results.map((r) => `
        <button class="item" data-code="${r.code}">
          <div class="ic">${r.weather.emoji}</div>
          <div class="main"><div class="t1">${r.market === "US" ? "🇺🇸" : "🇰🇷"} ${r.name}</div><div class="t2">${r.code} · ${r.sector_icon} ${r.sector}</div></div>
          <div class="right">
            <div class="p1">${px(r)}</div>
            <div class="p2 ${tone(r.change_pct)}">${sign(r.change_pct)}%</div>
          </div>
        </button>`).join("")
      : `<div class="search-empty">"${escapeHtml(q)}"에 맞는 종목이 없어요</div>`;
    box.classList.remove("hidden");
  } catch (e) { /* 다음 입력 때 다시 */ }
}
$("#search-results").addEventListener("click", (e) => {
  const it = e.target.closest(".item");
  if (it) openOrder(it.dataset.code, "buy");
});

// ---------- 코치 ----------
const SRC = { gemini: "AI · Gemini", openai: "AI", rule: "기본 답변" };
function showCoach(c) {
  $("#coach").classList.remove("hidden");
  const t = $("#coach-text");
  if (!c) {
    t.textContent = "";
    t.classList.add("coach-typing");
    $("#coach-src").textContent = "";
    return;
  }
  t.classList.remove("coach-typing");
  t.textContent = c.text;
  $("#coach-src").textContent = SRC[c.source] || "";
}
function hideCoach() { $("#coach").classList.add("hidden"); }

// 매매는 바로 끝내고, AI 코치 한마디는 따로 받아서 바꿔 끼워요.
async function upgradeCoach(tradeId) {
  if (state.portfolio?.coach_mode === "rule") return;
  $("#coach-src").textContent = "AI가 다듬는 중…";
  try {
    const c = await api(`/api/trade/${tradeId}/coach`, { method: "POST" });
    if (!$("#coach").classList.contains("hidden")) showCoach(c);
    const t = state.portfolio?.trades.find((x) => x.id === tradeId);
    if (t) { t.coach = c.text; t.coach_source = c.source; renderWallet(); }
  } catch (e) {
    $("#coach-src").textContent = SRC.rule;
  }
}
$("#coach-close").addEventListener("click", hideCoach);

// ---------- 지갑 ----------
async function loadPortfolio() {
  try {
    state.portfolio = await api("/api/portfolio");
    renderWallet();
  } catch (e) { /* 다음에 다시 */ }
}

function renderWallet() {
  const p = state.portfolio;
  if (!p) return;
  $("#w-total").textContent = `${won(p.total)}원`;
  if (p.started_at) {
    const days = Math.floor((Date.now() - new Date(p.started_at).getTime()) / 86400000) + 1;
    $("#sim-round").innerHTML = `가상 머니 <b>${manwon(p.start)} 원</b>으로 시작 · <b>${days}일째</b> 연습 중`;
  }
  const diff = p.total - p.start;
  $("#w-return").textContent = `${diff >= 0 ? "+" : ""}${won(diff)}원 (${sign(p.return_pct)}%)`;
  $("#w-return").className = `wallet-return ${tone(diff)}`;
  $("#w-cash").textContent = `${won(p.cash)}원`;
  $("#w-stock").textContent = `${won(p.stock_value)}원`;
  $("#w-invested").textContent = `${won(p.invested)}원`;
  $("#w-unreal").innerHTML = `<span class="${tone(p.unrealized)}">${p.unrealized > 0 ? "+" : ""}${won(p.unrealized)}원 (${sign(p.unrealized_pct)}%)</span>`;
  $("#w-real").innerHTML = `<span class="${tone(p.realized)}">${p.realized > 0 ? "+" : ""}${won(p.realized)}원</span>`;
  const cashPct = p.total ? (p.cash / p.total) * 100 : 100;
  $("#w-bar-cash").style.width = `${cashPct}%`;
  $("#w-bar-stock").style.width = `${100 - cashPct}%`;
  $("#w-cash-pct").textContent = `${cashPct.toFixed(0)}%`;
  $("#w-stock-pct").textContent = `${(100 - cashPct).toFixed(0)}%`;
  const t = new Date();
  $("#w-live").textContent = `· ${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")} 현재가 기준`;

  $("#holdings").innerHTML = p.holdings.length
    ? p.holdings.map((h) => `
      <button class="item holding" data-code="${h.code}">
        <div class="top">
          <div class="ic">${findQuote(h.code)?.weather.emoji || "📈"}</div>
          <div class="main"><div class="t1">${h.market === "US" ? "🇺🇸 " : ""}${h.name}</div><div class="t2">${won(h.qty)}주 · 오늘 <span class="${tone(h.today_pct)}">${sign(h.today_pct)}%</span></div></div>
          <div class="right">
            <div class="p1">${won(h.value)}원</div>
            <div class="p2 ${tone(h.pnl)}">${h.pnl > 0 ? "+" : ""}${won(h.pnl)} (${sign(h.pnl_pct)}%)</div>
          </div>
        </div>
        <div class="hold-grid">
          <span>평균 단가 <b>${won(h.avg_price)}원</b></span>
          <span>현재가 <b>${won(h.price)}원${h.currency === "USD" && h.native_price ? ` (${usd(h.native_price)})` : ""}</b></span>
          <span>매입금액 <b>${won(h.avg_price * h.qty)}원</b></span>
          <span>평가금액 <b>${won(h.value)}원</b></span>
        </div>
      </button>`).join("")
    : `<div class="empty">아직 산 주식이 없어요.<br>위의 🔍 종목 찾기나 시장 탭에서 첫 모의투자를 해 보세요 🌱</div>`;

  $("#journal").innerHTML = p.trades.length
    ? p.trades.map((t) => {
      const d = new Date(t.created_at.endsWith("Z") || t.created_at.includes("+") ? t.created_at : t.created_at + "Z");
      return `
      <div class="item journal">
        <div class="jt"><span><b class="${t.side}">${t.side === "buy" ? "매수" : "매도"}</b> ${t.name} ${won(t.qty)}주 · ${won(t.price)}원</span>
        <span class="flat">${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}</span></div>
        ${t.coach ? `<div class="jc">${escapeHtml(t.coach)}</div>` : ""}
      </div>`;
    }).join("")
    : `<div class="empty">매매하면 코치 구름이가 한마디씩 남겨 줘요.</div>`;
}

$("#holdings").addEventListener("click", (e) => {
  const it = e.target.closest(".item");
  if (it) openOrder(it.dataset.code, "sell");
});
// 주문 시트는 지금 보고 있는 시장과 상관없이 열려요 (findQuote가 두 시장을 다 찾아요).

// ---------- 새 모의투자 시작 (금액 고르기) ----------
const manwon = (n) => (n >= 100000000
  ? `${(n / 100000000).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}억`
  : `${won(n / 10000)}만`);
let resetAmount = 10000000;
function setResetAmount(a, fromInput) {
  resetAmount = a;
  document.querySelectorAll("#amount-grid button").forEach((b) => b.classList.toggle("active", +b.dataset.a === a));
  if (!fromInput) $("#amount-input").value = "";
  const [lo, hi] = state.portfolio?.start_range || [1000000, 1000000000];
  const ok = a >= lo && a <= hi;
  $("#reset-error").textContent = ok ? "" : `${manwon(lo)} 원 ~ ${manwon(hi)} 원 사이로 골라 주세요.`;
  $("#reset-go").disabled = !ok;
  $("#reset-go").textContent = ok ? `${manwon(a)} 원으로 새로 시작` : "금액을 골라 주세요";
}
$("#reset-open").addEventListener("click", () => {
  setResetAmount(state.portfolio?.start || 10000000);
  $("#reset-sheet").classList.remove("hidden");
});
$("#amount-grid").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) setResetAmount(+b.dataset.a);
});
$("#amount-input").addEventListener("input", () => {
  const v = Math.round(parseFloat($("#amount-input").value || "0") * 10000);
  setResetAmount(v, true);
});
$("#reset-go").addEventListener("click", async () => {
  const btn = $("#reset-go");
  btn.disabled = true;
  try {
    await api("/api/reset", { method: "POST", body: JSON.stringify({ amount: resetAmount }) });
    await loadPortfolio();
    closeSheets();
    showCoach({ text: `새 모의투자를 시작했어요! 가상 머니 ${manwon(resetAmount)} 원으로 차근차근 연습해 봐요 🌱`, source: "" });
  } catch (e) {
    $("#reset-error").textContent = e.message;
  } finally {
    btn.disabled = false;
  }
});

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- 탭 / 시트 ----------
function goTab(view) {
  const sel = view === "weather" ? `.tab[data-view="weather"][data-m="${state.market}"]` : `.tab[data-view="${view}"]`;
  document.querySelector(sel)?.click();
}
document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-go]");
  if (go) goTab(go.dataset.go);
});
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === b));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${b.dataset.view}`));
  if (b.dataset.m && b.dataset.m !== state.market) setMarket(b.dataset.m);
  hideCoach();
  window.scrollTo(0, 0);
  if (b.dataset.view === "chat") renderChat();
  if (b.dataset.view === "wallet") loadPortfolio();
}));

function closeSheets() {
  document.querySelectorAll(".sheet-wrap").forEach((s) => s.classList.add("hidden"));
  state.openSector = null;
}
document.querySelectorAll(".sheet-wrap").forEach((w) => w.addEventListener("click", (e) => {
  if (e.target === w) {
    w.classList.add("hidden");
    if (w.id === "sector-sheet") state.openSector = null;
  }
}));

// ---------- 시작 ----------
// ---------- 구름이에게 질문하기 ----------
const CHAT_KEY = "chat";
state.chat = [];
try { state.chat = JSON.parse(localStorage.getItem(CHAT_KEY) || "[]"); } catch (e) {}
const saveChat = () => { try { localStorage.setItem(CHAT_KEY, JSON.stringify(state.chat.slice(-30))); } catch (e) {} };

function renderChat() {
  const list = $("#chat-list");
  const greet = { role: "coach", text: "안녕하세요, 구름이예요 ☁️\n오늘 시장, 궁금한 종목, 내 모의투자 계좌를 물어보세요. 시세와 내 매매 기록을 보고 답해 드릴게요." };
  list.innerHTML = [greet, ...state.chat].map((m) => `
    <div class="msg m-${m.role}">${escapeHtml(m.text)}${m.role === "coach" && m.source ? `<small>${SRC[m.source] || ""}</small>` : ""}</div>`).join("")
    + (state.asking ? `<div class="msg m-coach typing"></div>` : "");
  renderChips();
  window.scrollTo(0, document.body.scrollHeight);
}

function renderChips() {
  const w = state.weathers[state.market];
  const chips = ["오늘 시장 어때?"];
  if (w) {
    const all = w.sectors.flatMap((s) => s.stocks);
    const big = all.sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct))[0];
    if (big) chips.push(`${big.name} 왜 ${big.change_pct >= 0 ? "올랐어" : "떨어졌어"}?`);
  }
  chips.push("내 계좌 어때?", "분산 투자가 뭐야?", "손절은 언제 해야 해?");
  $("#chips").innerHTML = chips.map((c) => `<button type="button">${escapeHtml(c)}</button>`).join("");
}
$("#chips").addEventListener("click", (e) => {
  if (e.target.tagName === "BUTTON") sendQuestion(e.target.textContent);
});

async function sendQuestion(q) {
  q = (q || "").trim();
  if (!q || state.asking || $("#chat-send").disabled) return;
  const history = state.chat.slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 1200) }));
  state.chat.push({ role: "user", text: q });
  state.asking = true;
  $("#chat-send").disabled = true;
  renderChat();
  const msg = { role: "coach", text: "" };
  try {
    // 답이 만들어지는 대로 한 줄씩 받아서 바로 보여줘요.
    const res = await fetch("/api/ask/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ question: q, history }),
    });
    if (!res.ok || !res.body) throw new Error("잠시 뒤 다시 시도해 주세요.");
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const ev = JSON.parse(line);
        if (ev.t) {
          if (!msg.text) { state.chat.push(msg); state.asking = false; }
          msg.text += ev.t;
        }
        if (ev.done) msg.source = ev.done;
        renderChat();
      }
    }
    if (!msg.text) throw new Error("답이 비어 있어요.");
  } catch (e) {
    if (!msg.text) state.chat.push({ role: "coach", text: `앗, 답을 못 가져왔어요. ${e.message}` });
  } finally {
    state.asking = false;
    $("#chat-send").disabled = false;
    saveChat();
    renderChat();
  }
}
$("#chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("#chat-q").value;
  $("#chat-q").value = "";
  sendQuestion(q);
});
$("#chat-clear").addEventListener("click", () => { state.chat = []; saveChat(); renderChat(); });

// ---------- 주간 리포트 ----------
$("#report-btn").addEventListener("click", async () => {
  const body = $("#report-body");
  body.innerHTML = `<div class="rp-top"><div class="wx">☁️</div><h3>리포트를 쓰는 중…</h3><p>구름이가 이번 주 기록을 읽고 있어요</p></div>`;
  $("#report-sheet").classList.remove("hidden");
  try {
    const r = await api("/api/report");
    const st = r.stats;
    const money = (n) => `${n > 0 ? "+" : ""}${won(n)}원`;
    body.innerHTML = `
      <div class="rp-top"><div class="wx">${r.weather.emoji}</div><h3>이번 주는 ${r.weather.label}</h3><p>최근 ${st.days}일 기록 · 수익률과 매매 습관을 함께 봤어요</p></div>
      <div class="rp-grid">
        <div><span>매매</span><b>${st.trades}번</b></div>
        <div><span>실현 손익</span><b class="${tone(st.realized)}">${money(st.realized)}</b></div>
        <div><span>매도 승률</span><b>${st.win_rate == null ? "-" : st.win_rate + "%"}</b></div>
        <div><span>총 수익률</span><b class="${tone(st.return_pct)}">${sign(st.return_pct)}%</b></div>
        <div><span>추격 매수</span><b>${st.chase_buys}번</b></div>
        <div><span>10분 단타</span><b>${st.quick_flips}번</b></div>
      </div>
      <div class="rp-text">${escapeHtml(r.text)}<small>☁️ 코치 구름이 · ${SRC[r.source] || ""}</small></div>
      <div class="rp-tags">
        ${st.top_stocks.length ? `많이 거래한 종목: ${escapeHtml(st.top_stocks.join(", "))}<br>` : ""}
        ${st.top_sectors.length ? `많이 거래한 업종: ${escapeHtml(st.top_sectors.join(", "))}<br>` : ""}
        현금 비중 ${st.cash_pct}%${st.top_holding ? ` · 가장 큰 보유 ${escapeHtml(st.top_holding)} ${st.top_holding_pct}%` : ""}
      </div>`;
  } catch (e) {
    body.innerHTML = `<div class="rp-top"><div class="wx">🌧️</div><h3>리포트를 못 만들었어요</h3><p>${escapeHtml(e.message)}</p></div>`;
  }
});

// 메인에서 종목 찾기: 시장 탭의 검색창으로
$("#find-btn").addEventListener("click", () => {
  goTab("weather");
  setTimeout(() => $("#search-q").focus(), 50);
});
$("#me-reset").addEventListener("click", () => $("#reset-open").click());

// ---------- 카카오·구글 로그인 ----------
const PROVIDER = { kakao: "카카오", google: "구글" };
const KAKAO_ICON = `<span class="lg">💬</span>`;
const GOOGLE_ICON = `<svg class="lg" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>`;

async function loadMe() {
  try {
    state.me = await api("/api/me");
  } catch (e) {
    return;
  }
  renderLogin();
}

function renderLogin() {
  const card = $("#login-card");
  const me = state.me;
  if (!me) return;
  const label = me.user ? (me.user.nickname || "내 정보") : "로그인";
  document.querySelectorAll(".me-label, .me-tab-label").forEach((el) => { el.textContent = label; });
  if (me.user) {
    card.className = "login-card me";
    card.innerHTML = `
      <div class="face">${me.user.provider === "kakao" ? "💬" : "🔵"}</div>
      <div class="who"><b>${escapeHtml(me.user.nickname || "회원")}님</b>
        <small>${PROVIDER[me.user.provider] || ""} 계정으로 로그인 · 모의투자 기록이 계정에 저장돼요</small></div>
      <div class="lc-links"><button id="logout-btn">로그아웃</button><button id="leave-btn">회원 탈퇴</button></div>`;
    return;
  }
  const on = (p) => me.providers.includes(p);
  card.className = "login-card";
  card.innerHTML = `
    <div class="lc-title">🔐 간편 로그인 · 회원가입</div>
    <div class="lc-sub">처음이면 자동으로 가입돼요. 지금까지 하던 모의투자를 그대로 이어서, 다른 기기에서도 볼 수 있어요.</div>
    <div class="login-btns">
      <a class="login-btn kakao${on("kakao") ? "" : " off"}" href="/auth/kakao/login">${KAKAO_ICON}카카오로 시작하기</a>
      <a class="login-btn google${on("google") ? "" : " off"}" href="/auth/google/login">${GOOGLE_ICON}구글로 시작하기</a>
    </div>
    ${me.providers.length < 2 ? `<div class="login-note">⚙️ ${me.providers.length ? "흐린 버튼은" : "아직 로그인이"} 준비 중이에요. 운영자가 Render에 카카오·구글 키를 넣으면 켜져요.</div>` : ""}`;
}

$("#login-card").addEventListener("click", async (e) => {
  if (e.target.id === "logout-btn") {
    await api("/auth/logout", { method: "POST" });
    location.href = "/";
  }
  if (e.target.id === "leave-btn") {
    if (!confirm("탈퇴하면 회원 정보와 모의투자 기록이 바로 모두 지워져요. 탈퇴할까요?")) return;
    await api("/api/me", { method: "DELETE" });
    location.href = "/";
  }
});

// 로그인하고 돌아왔을 때: 바로 모의투자 탭을 보여주고 인사해요.
function afterLogin() {
  const flag = new URLSearchParams(location.search).get("login");
  if (!flag) return;
  history.replaceState(null, "", "/");
  setTimeout(() => {
    goTab("wallet");
    const name = state.me?.user?.nickname;
    const text = flag === "fail"
      ? "로그인을 못 했어요. 잠시 뒤 다시 시도해 주세요."
      : flag === "new"
        ? `${name ? name + "님, " : ""}가입을 환영해요! 지금까지의 모의투자가 내 계정에 저장됐어요 🌱`
        : `${name ? name + "님, " : ""}다시 오셨네요! 내 계정의 모의투자로 돌아왔어요.`;
    showCoach({ text, source: "" });
  }, 200);
}

// ---------- 첫 화면: 로딩 → 바로 모의투자 ----------
async function boot() {
  const t0 = Date.now();
  await Promise.all([loadWeather("KR"), loadWeather("US"), loadPortfolio(), loadMe()]);
  setMarket(state.market);
  const relogin = new URLSearchParams(location.search).has("login");
  const wait = (relogin ? 0 : 1200) - (Date.now() - t0);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  $("#splash").classList.add("out");
  setTimeout(() => $("#splash").remove(), 500);
  if (relogin) afterLogin();
}

boot();
// 1분마다 시세를 다시 받아 지갑 평가금액도 같이 바꿔요.
setInterval(async () => {
  const open = !$("#order-sheet").classList.contains("hidden") && state.order;
  const om = open && (state.order.currency === "USD" ? "US" : "KR");
  await Promise.all([loadWeather(state.market), om && om !== state.market ? loadWeather(om) : null, loadPortfolio()]);
  if (open && state.order) {
    state.order = findQuote(state.order.code) || state.order;
    renderOrder();
    loadChart(); // 그래프 끝도 지금 가격으로
  }
}, 60_000);
