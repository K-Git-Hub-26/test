/* ====================================================
   MarketView — app.js
   Live market data via Yahoo Finance (no API key needed)
   ==================================================== */

// ── Default markets ──────────────────────────────────
const DEFAULT_MARKETS = [
  { sym: "^GSPC",   name: "S&P 500",        type: "index" },
  { sym: "^IXIC",   name: "NASDAQ",          type: "index" },
  { sym: "^DJI",    name: "Dow Jones",       type: "index" },
  { sym: "^RUT",    name: "Russell 2000",    type: "index" },
  { sym: "AAPL",    name: "Apple",           type: "stock" },
  { sym: "MSFT",    name: "Microsoft",       type: "stock" },
  { sym: "NVDA",    name: "Nvidia",          type: "stock" },
  { sym: "TSLA",    name: "Tesla",           type: "stock" },
  { sym: "AMZN",    name: "Amazon",          type: "stock" },
  { sym: "GOOGL",   name: "Alphabet",        type: "stock" },
  { sym: "BTC-USD", name: "Bitcoin",         type: "crypto" },
  { sym: "ETH-USD", name: "Ethereum",        type: "crypto" },
  { sym: "SOL-USD", name: "Solana",          type: "crypto" },
  { sym: "GC=F",    name: "Gold",            type: "commodity" },
  { sym: "CL=F",    name: "Crude Oil",       type: "commodity" },
  { sym: "EURUSD=X",name: "EUR/USD",         type: "fx" },
  { sym: "GBPUSD=X",name: "GBP/USD",         type: "fx" },
];

const QUICK_ADD_SUGGESTIONS = [
  { sym: "META",    name: "Meta",            type: "stock" },
  { sym: "JPM",     name: "JPMorgan",        type: "stock" },
  { sym: "^VIX",    name: "VIX",             type: "index" },
  { sym: "XRP-USD", name: "XRP",             type: "crypto" },
  { sym: "SI=F",    name: "Silver",          type: "commodity" },
  { sym: "USDJPY=X",name: "USD/JPY",         type: "fx" },
  { sym: "^N225",   name: "Nikkei 225",      type: "index" },
  { sym: "^FTSE",   name: "FTSE 100",        type: "index" },
];

// ── State ─────────────────────────────────────────────
let markets   = [];
let priceData = {};       // { sym: { price, change, pct, high, low, open, vol, name } }
let sparkData = {};       // { sym: [array of recent prices] }
let filter    = "all";
let refreshMs = 30000;
let refreshTimer;
const PROXY   = "https://corsproxy.io/?";
const YF_BASE = "https://query1.finance.yahoo.com/v8/finance/quote?formatted=false&symbols=";
const CHART_BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";

// ── Init ──────────────────────────────────────────────
function loadState() {
  try {
    const saved = localStorage.getItem("mv_markets");
    markets = saved ? JSON.parse(saved) : [...DEFAULT_MARKETS];
    refreshMs = Number(localStorage.getItem("mv_refresh") || 30000);
    const theme = localStorage.getItem("mv_theme") || "dark";
    if (theme === "light") document.body.classList.add("light");
  } catch { markets = [...DEFAULT_MARKETS]; }
}

function saveState() {
  localStorage.setItem("mv_markets", JSON.stringify(markets));
  localStorage.setItem("mv_refresh", refreshMs);
}

// ── API fetch ─────────────────────────────────────────
async function fetchQuotes(symbols) {
  const chunk = symbols.join(",");
  const url   = `${YF_BASE}${encodeURIComponent(chunk)}`;
  try {
    let res = await fetch(url);
    if (!res.ok) throw new Error("direct failed");
    const j = await res.json();
    return j?.quoteResponse?.result || [];
  } catch {
    // fallback: CORS proxy
    try {
      let res = await fetch(PROXY + encodeURIComponent(url));
      if (!res.ok) throw new Error("proxy failed");
      const j = await res.json();
      return j?.quoteResponse?.result || [];
    } catch (e) {
      console.warn("Fetch failed:", e);
      return [];
    }
  }
}

async function fetchSparkline(sym) {
  const url = `${CHART_BASE}${encodeURIComponent(sym)}?interval=1d&range=5d`;
  try {
    let res = await fetch(url);
    if (!res.ok) throw new Error();
    const j = await res.json();
    const closes = j?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || [];
    return closes.filter(Boolean);
  } catch {
    try {
      let res = await fetch(PROXY + encodeURIComponent(url));
      const j = await res.json();
      return (j?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter(Boolean);
    } catch { return []; }
  }
}

// ── Refresh loop ──────────────────────────────────────
async function refresh() {
  if (!markets.length) return;
  const symbols = markets.map(m => m.sym);

  // fetch in chunks of 10 to avoid URL length limits
  const chunks = [];
  for (let i = 0; i < symbols.length; i += 10) chunks.push(symbols.slice(i, i+10));

  const allResults = [];
  for (const chunk of chunks) {
    const r = await fetchQuotes(chunk);
    allResults.push(...r);
  }

  allResults.forEach(q => {
    priceData[q.symbol] = {
      price:  q.regularMarketPrice,
      change: q.regularMarketChange,
      pct:    q.regularMarketChangePercent,
      high:   q.regularMarketDayHigh,
      low:    q.regularMarketDayLow,
      open:   q.regularMarketOpen,
      vol:    q.regularMarketVolume,
      name:   q.longName || q.shortName || q.symbol,
      mktCap: q.marketCap,
    };
    // update known name from API
    const m = markets.find(x => x.sym === q.symbol);
    if (m && (q.longName || q.shortName)) {
      m.name = q.longName || q.shortName || m.name;
    }
  });

  // sparklines — only fetch once or when missing
  await Promise.all(
    markets
      .filter(m => !sparkData[m.sym])
      .map(async m => { sparkData[m.sym] = await fetchSparkline(m.sym); })
  );

  renderGrid();
  updateTicker();
  const now = new Date();
  document.getElementById("last-updated").textContent =
    "Updated " + now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, refreshMs);
}

// ── Render ────────────────────────────────────────────
function fmt(num, decimals = 2) {
  if (num == null || isNaN(num)) return "—";
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

function fmtPrice(num) {
  if (num == null || isNaN(num)) return "—";
  if (num >= 1000) return "$" + fmt(num, 2);
  if (num >= 1)    return "$" + fmt(num, 2);
  return "$" + fmt(num, 4);
}

function fmtVol(n) {
  if (!n) return "—";
  if (n >= 1e9) return (n/1e9).toFixed(1) + "B";
  if (n >= 1e6) return (n/1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n/1e3).toFixed(0) + "K";
  return n;
}

function renderSparkline(container, values) {
  container.innerHTML = "";
  if (!values || values.length < 2) return;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = max - min || 1;
  const last  = values[values.length - 1];
  const first = values[0];
  const up    = last >= first;

  values.forEach(v => {
    const bar = document.createElement("div");
    bar.className = "spark-bar";
    const pct = ((v - min) / range) * 100;
    bar.style.height = Math.max(3, pct * 0.9 + 5) + "%";
    bar.style.background = up ? "rgba(34,197,94,.55)" : "rgba(239,68,68,.55)";
    container.appendChild(bar);
  });
}

function renderGrid() {
  const grid = document.getElementById("market-grid");
  const empty = document.getElementById("empty-state");
  const visible = markets.filter(m => filter === "all" || m.type === filter);

  if (!visible.length) {
    grid.innerHTML = "";
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  visible.forEach(m => {
    const d = priceData[m.sym];
    const pos = d ? d.pct >= 0 : null;
    const cardId = `card-${m.sym.replace(/[^a-zA-Z0-9]/g,"-")}`;
    let card = document.getElementById(cardId);

    if (!card) {
      card = document.createElement("div");
      card.id = cardId;
      card.className = "market-card" + (d ? "" : " skeleton");
      grid.appendChild(card);
    }

    if (!d) {
      card.innerHTML = `
        <div class="card-header">
          <div>
            <div class="card-sym">${m.sym}</div>
            <div class="card-name">${m.name}</div>
          </div>
          <span class="card-badge badge-${m.type}">${m.type}</span>
        </div>
        <div class="card-price">Loading…</div>`;
      return;
    }

    card.classList.remove("skeleton");
    const absPct = Math.min(Math.abs(d.pct || 0), 100);

    card.innerHTML = `
      <button class="card-remove" title="Remove" data-sym="${m.sym}">&#10005;</button>
      <div class="card-header">
        <div>
          <div class="card-sym">${m.sym}</div>
          <div class="card-name" title="${d.name || m.name}">${d.name || m.name}</div>
        </div>
        <span class="card-badge badge-${m.type}">${m.type}</span>
      </div>
      <div class="card-price">${fmtPrice(d.price)}</div>
      <div class="card-change ${pos ? "pos" : "neg"}">
        <span>${pos ? "▲" : "▼"} ${fmt(Math.abs(d.change))} (${fmt(Math.abs(d.pct))}%)</span>
        <div class="change-bar">
          <div class="change-bar-fill" style="width:${absPct}%"></div>
        </div>
      </div>
      <div class="card-sparkline" id="spark-${cardId}"></div>
      <div class="card-meta">
        <span>H: ${fmtPrice(d.high)}</span>
        <span>L: ${fmtPrice(d.low)}</span>
        <span>Vol: ${fmtVol(d.vol)}</span>
      </div>`;

    renderSparkline(card.querySelector(`#spark-${cardId}`), sparkData[m.sym]);
  });

  // remove cards for markets no longer showing
  Array.from(grid.children).forEach(card => {
    const sym = card.id.replace("card-","").replace(/-/g, match => {
      // can't reliably reverse, just check if corresponding market exists
      return match;
    });
    // simpler: check data attribute
    const removeBtn = card.querySelector(".card-remove");
    if (removeBtn) {
      const s = removeBtn.dataset.sym;
      if (!visible.find(m => m.sym === s)) card.remove();
    }
  });
}

// ── Ticker tape ───────────────────────────────────────
function updateTicker() {
  const ticker = document.getElementById("ticker");
  if (!Object.keys(priceData).length) return;

  const items = markets
    .filter(m => priceData[m.sym])
    .map(m => {
      const d = priceData[m.sym];
      const pos = d.pct >= 0;
      return `
        <span class="ticker-item">
          <span class="t-sym">${m.sym}</span>
          <span class="t-price">${fmtPrice(d.price)}</span>
          <span class="t-chg ${pos?"pos":"neg"}">${pos?"▲":"▼"}${fmt(Math.abs(d.pct))}%</span>
        </span>`;
    }).join("");

  ticker.innerHTML = items + items; // duplicate for seamless loop
}

// ── Add market ────────────────────────────────────────
async function addMarket(sym, name, type) {
  sym = sym.trim().toUpperCase();
  if (!sym) return;
  if (markets.find(m => m.sym === sym)) {
    showModalError(`${sym} is already on your dashboard.`);
    return;
  }

  const entry = { sym, name: name || sym, type: type || "stock" };
  markets.push(entry);
  saveState();
  renderGrid();

  // immediately fetch data for new symbol
  const results = await fetchQuotes([sym]);
  if (!results.length) {
    showModalError(`Could not find "${sym}". Check the symbol and try again.`);
    markets = markets.filter(m => m.sym !== sym);
    saveState();
    renderGrid();
    return;
  }
  const q = results[0];
  priceData[sym] = {
    price: q.regularMarketPrice, change: q.regularMarketChange,
    pct: q.regularMarketChangePercent, high: q.regularMarketDayHigh,
    low: q.regularMarketDayLow, open: q.regularMarketOpen,
    vol: q.regularMarketVolume, name: q.longName || q.shortName || sym,
  };
  entry.name = priceData[sym].name;
  entry.type = detectType(q);
  sparkData[sym] = await fetchSparkline(sym);
  saveState();
  renderGrid();
  updateTicker();
  closeModals();
}

function detectType(q) {
  const sym = q.symbol || "";
  if (sym.includes("-USD") || sym.includes("-BTC")) return "crypto";
  if (sym.includes("=X"))  return "fx";
  if (sym.includes("=F"))  return "commodity";
  if (sym.startsWith("^")) return "index";
  return "stock";
}

function removeMarket(sym) {
  markets = markets.filter(m => m.sym !== sym);
  delete priceData[sym];
  delete sparkData[sym];
  saveState();
  renderGrid();
  updateTicker();
  renderManagedList();
}

// ── Modal helpers ─────────────────────────────────────
function closeModals() {
  document.getElementById("add-modal").classList.add("hidden");
  document.getElementById("settings-modal").classList.add("hidden");
  document.getElementById("modal-error").classList.add("hidden");
  document.getElementById("symbol-input").value = "";
}

function showModalError(msg) {
  const el = document.getElementById("modal-error");
  el.textContent = msg;
  el.classList.remove("hidden");
}

// ── Settings: managed list ─────────────────────────────
function renderManagedList() {
  const list = document.getElementById("managed-list");
  list.innerHTML = markets.map(m => `
    <div class="managed-item">
      <span>${m.name} <span style="color:var(--text2);font-size:.75rem">(${m.sym})</span></span>
      <button class="remove-sym" data-sym="${m.sym}" title="Remove">&#10005;</button>
    </div>`).join("");
}

// ── Event listeners ───────────────────────────────────
document.getElementById("add-market-btn").onclick = () => {
  document.getElementById("add-modal").classList.remove("hidden");
  document.getElementById("symbol-input").focus();
  renderQuickChips();
};

document.getElementById("modal-close").onclick  = closeModals;
document.getElementById("settings-close").onclick = closeModals;

document.getElementById("settings-btn").onclick = () => {
  document.getElementById("settings-modal").classList.remove("hidden");
  renderManagedList();
};

document.getElementById("symbol-add-btn").onclick = async () => {
  const val = document.getElementById("symbol-input").value.trim();
  if (val) await addMarket(val);
};

document.getElementById("symbol-input").addEventListener("keydown", async e => {
  if (e.key === "Enter") {
    const val = e.target.value.trim();
    if (val) await addMarket(val);
  }
});

document.getElementById("market-grid").addEventListener("click", e => {
  const btn = e.target.closest(".card-remove");
  if (btn) removeMarket(btn.dataset.sym);
});

document.getElementById("managed-list").addEventListener("click", e => {
  const btn = e.target.closest(".remove-sym");
  if (btn) { removeMarket(btn.dataset.sym); renderManagedList(); }
});

document.addEventListener("click", e => {
  if (e.target.classList.contains("modal-overlay")) closeModals();
});

// Filter buttons
document.querySelectorAll(".filter-btn").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    filter = btn.dataset.filter;
    renderGrid();
  };
});

// Refresh interval
document.getElementById("refresh-select").onchange = e => {
  refreshMs = Number(e.target.value);
  localStorage.setItem("mv_refresh", refreshMs);
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, refreshMs);
};

// Theme
document.getElementById("theme-select").onchange = e => {
  const t = e.target.value;
  document.body.classList.toggle("light", t === "light");
  localStorage.setItem("mv_theme", t);
};

// Reset
document.getElementById("reset-btn").onclick = () => {
  if (!confirm("Reset all markets to default?")) return;
  markets   = [...DEFAULT_MARKETS];
  priceData = {};
  sparkData = {};
  saveState();
  closeModals();
  renderGrid();
  refresh();
};

function renderQuickChips() {
  const container = document.getElementById("quick-chips");
  container.innerHTML = QUICK_ADD_SUGGESTIONS.map(s => {
    const added = !!markets.find(m => m.sym === s.sym);
    return `<span class="quick-chip${added?" added":""}" data-sym="${s.sym}" data-name="${s.name}" data-type="${s.type}">${s.sym}</span>`;
  }).join("");
}

document.getElementById("quick-chips").addEventListener("click", async e => {
  const chip = e.target.closest(".quick-chip");
  if (!chip || chip.classList.contains("added")) return;
  await addMarket(chip.dataset.sym, chip.dataset.name, chip.dataset.type);
  renderQuickChips();
});

// Sync refresh select on load
document.getElementById("refresh-select").value = String(refreshMs);

// ── Boot ──────────────────────────────────────────────
loadState();
renderGrid();      // render skeleton cards immediately
refresh();         // then fetch live data
