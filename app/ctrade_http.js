// The one data boundary between the desktop UI and ctrade.
//
// The upstream application speaks Longbridge OpenAPI paths and shapes. This
// fork keeps the UI's vocabulary and translates those paths to the two ctrade
// services: cli-server for account facts and szmd for market data. Watchlists
// are the ctrade CLI's own `~/.ctrade/watchlist.json`, so both clients stay in
// sync.

import { readFile, writeFile } from "fs/promises";
import { CTRADE_DIR, accessToken, currentServer } from "./ctrade_auth.js";
import { fetchQuoteSnapshot, fetchQuoteSnapshots, lookupInstrument } from "./ctrade_market.js";
import { startedToday, toLongbridgeOrder, toLongbridgeOrders } from "./ctrade_orders.js";

export const TRADE_ORDER_PATH = "/v1/trade/order";

// Longbridge Lite displays USD totals. The ctrade account is CNY; this is the
// conversion used to keep the existing portfolio arithmetic meaningful. It is
// a display conversion only — orders and balances still go to the broker in
// CNY.
const CNY_TO_USD = 0.139;
const ORDER_PAGE_LIMIT = 500;

function watchlistPath() {
  return `${CTRADE_DIR}/watchlist.json`;
}

function parseWatchlist(text) {
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) return [];
  return [
    ...new Set(
      parsed
        .map((entry) =>
          typeof entry === "string"
            ? entry
            : entry && typeof entry === "object"
              ? entry.symbol
              : null,
        )
        .filter((symbol) => typeof symbol === "string" && symbol.length > 0),
    ),
  ];
}

async function readWatchlist() {
  try {
    return parseWatchlist(await readFile(watchlistPath(), "utf8"));
  } catch (_) {
    return [];
  }
}

async function writeWatchlist(symbols) {
  await writeFile(
    watchlistPath(),
    `${JSON.stringify([...new Set(symbols)], null, 2)}\n`,
    "utf8",
  );
}

function marketOf(symbol) {
  const text = String(symbol ?? "");
  const dot = text.lastIndexOf(".");
  return dot < 0 ? "" : text.slice(dot + 1).toUpperCase();
}

async function watchlistGroups() {
  const symbols = await readWatchlist();
  let quotes = [];
  try {
    quotes = await fetchQuoteSnapshots(symbols);
  } catch (_) {
    // The market service can be down while the account service is usable.
  }
  const names = new Map();
  for (const quote of quotes) {
    const symbol = quote?.code && quote?.market ? `${quote.code}.${quote.market}` : "";
    if (symbol && quote.name) names.set(symbol, quote.name);
  }
  const securities = [];
  for (const symbol of symbols) {
    let name = names.get(symbol);
    if (!name) {
      try {
        name = (await lookupInstrument(symbol))?.name;
      } catch (_) {
        name = undefined;
      }
    }
    securities.push({
      symbol,
      name: name || String(symbol).split(".")[0] || symbol,
      market: marketOf(symbol),
    });
  }
  return {
    data: {
      groups: [
        {
          id: "1",
          name: "自选",
          securities,
        },
      ],
    },
  };
}

async function addWatchlist(body) {
  const symbols = await readWatchlist();
  const incoming = Array.isArray(body?.securities) ? body.securities : [];
  const mode = String(body?.mode ?? "");
  if (mode === "remove") {
    const drop = new Set(incoming.map((symbol) => String(symbol ?? "").trim().toUpperCase()));
    await writeWatchlist(symbols.filter((symbol) => !drop.has(symbol)));
    return { data: { groups: (await watchlistGroups()).data.groups } };
  }
  if (mode !== "add") throw new Error(`不支持的 watchlist 操作: ${mode}`);
  const normalized = incoming.map((symbol) => String(symbol ?? "").trim().toUpperCase());
  for (const symbol of normalized) {
    if (!symbol || !symbol.includes(".")) {
      throw new Error(`证券代码格式错误: ${String(symbol)}`);
    }
    const instrument = await lookupInstrument(symbol);
    if (!instrument || instrument.symbol !== symbol) {
      throw new Error(`未找到证券: ${symbol}`);
    }
  }
  await writeWatchlist([...new Set([...symbols, ...normalized])]);
  return { data: { groups: (await watchlistGroups()).data.groups } };
}

async function guardOrderPrice(request) {
  let snapshot = null;
  try {
    snapshot = await fetchQuoteSnapshot(request.instrument);
  } catch (_) {
    // The server's preview still owns the canonical checks when the market
    // service is unavailable.
    return;
  }
  if (!snapshot) return;
  const price = Number(request.price);
  const upLimit = Number(snapshot.up_limit);
  const downLimit = Number(snapshot.down_limit);
  if (!Number.isFinite(price)) return;
  if (Number.isFinite(upLimit) && upLimit > 0 && price > upLimit + 1e-6) {
    throw new Error(`委托价格 ${request.price} 超过涨停价格 ${snapshot.up_limit}`);
  }
  if (Number.isFinite(downLimit) && downLimit > 0 && price < downLimit - 1e-6) {
    throw new Error(`委托价格 ${request.price} 低于跌停价格 ${snapshot.down_limit}`);
  }
}

function serverError(json, fallback) {
  const error = json && typeof json === "object" ? json.error : null;
  if (error && typeof error === "object" && typeof error.message === "string") return error.message;
  if (typeof error === "string") return error;
  if (json && typeof json === "object" && typeof json.message === "string") return json.message;
  return fallback;
}

async function request(path, options = {}) {
  const token = await accessToken();
  const server = await currentServer();
  const response = await fetch(`${server}${path}`, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
      Authorization: `Bearer ${token}`,
    },
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    json = null;
  }
  if (!response.ok) {
    throw new Error(serverError(json, `请求失败 (HTTP ${response.status})`));
  }
  return json;
}

async function getJSON(path) {
  return request(path);
}

async function postJSON(path, body) {
  return request(path, { method: "POST", body: JSON.stringify(body ?? {}) });
}

function money(value) {
  const number = Number(value);
  return Number.isFinite(number) ? (number * CNY_TO_USD).toFixed(2) : "--";
}

function allOrders() {
  return getJSON(`/api/v1/orders?limit=${ORDER_PAGE_LIMIT}`).then((payload) =>
    toLongbridgeOrders(payload?.orders ?? []),
  );
}

async function ordersFor(period) {
  const rows = await allOrders();
  const today = rows.filter((order) => startedToday(order));
  const history = rows.filter((order) => !startedToday(order));
  return { data: { orders: period === "history" ? history : today } };
}

async function account() {
  const payload = await getJSON("/api/v1/balances");
  const balances = Array.isArray(payload?.balances) ? payload.balances : [];
  const balance = balances.find((entry) => entry.currency === "CNY") ?? balances[0];
  if (!balance) throw new Error("柜台没有返回资金余额");
  return {
    net_assets: money(balance.total_assets),
    total_cash: money(balance.cash),
    buy_power: money(balance.available),
    risk_level: "Normal",
  };
}

async function holdings() {
  const payload = await getJSON("/api/v1/positions");
  const rows = Array.isArray(payload?.positions) ? payload.positions : [];
  const positions = rows
    .filter((position) => Number(position?.qty) > 0)
    .map((position) => ({
      symbol: String(position.instrument ?? ""),
      name: position.name || String(position.instrument ?? "").split(".")[0],
      quantity: String(position.qty),
      available: String(position.available),
      cost_price: String(position.cost_price ?? "0.000"),
      currency: "CNY",
    }));
  return { data: { stock_positions: positions } };
}

const EXCHANGE_RATES = {
  data: {
    exchanges: [
      {
        base_currency: "USD",
        other_currency: "CNY",
        average_rate: CNY_TO_USD,
      },
    ],
  },
};

/** Read-only fetches used by the view; each path is explicitly allowed. */
export async function get(path, _query = {}) {
  switch (path) {
    case "/v1/watchlist/groups":
      return watchlistGroups();
    case "/v1/asset/account":
      return account();
    case "/v1/asset/stock":
      return holdings();
    case "/v1/asset/exchange_rates":
      return EXCHANGE_RATES;
    case "/v1/trade/order/today":
      return ordersFor("today");
    case "/v1/trade/order/history":
      return ordersFor("history");
    default:
      throw new Error(`未适配的只读接口: ${path}`);
  }
}

export async function put(path, body) {
  if (path === "/v1/watchlist/groups") {
    return addWatchlist(body);
  }
  if (path === TRADE_ORDER_PATH) {
    throw new Error("试运行暂不支持改单；请先撤单后重新委托");
  }
  throw new Error(`未适配的更新接口: ${path}`);
}

export async function post(path, body) {
  if (path !== TRADE_ORDER_PATH) throw new Error(`未适配的下单接口: ${path}`);
  const orderType = String(body?.order_type ?? "LO");
  if (orderType !== "LO") {
    throw new Error("试运行仅支持限价单 (LO)");
  }
  const request = {
    instrument: String(body?.symbol ?? ""),
    side: String(body?.side ?? "").toLowerCase(),
    kind: "limit",
    price: String(body?.submitted_price ?? ""),
    qty: Number(body?.submitted_quantity ?? 0),
  };
  await guardOrderPrice(request);
  const preview = await postJSON("/api/v1/orders/preview", request);
  return postJSON("/api/v1/orders", { preview_id: preview.preview_id });
}

export async function del(path, body) {
  if (path !== TRADE_ORDER_PATH) throw new Error(`未适配的撤单接口: ${path}`);
  const orderId = String(body?.order_id ?? body?.orderId ?? "");
  if (!orderId) throw new Error("缺少委托号");
  return postJSON(`/api/v1/orders/${encodeURIComponent(orderId)}/cancel`, {});
}
