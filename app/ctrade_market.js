// Public market-data boundary: szmd, not Longbridge OpenAPI.
//
// The ctrade TUI already reads szmd directly for its watchlist and chart. The
// desktop client uses that same unauthenticated service for quote snapshots,
// depth, ticks and minute bars, while account facts continue through
// cli-server.

import { marketServer } from "./ctrade_auth.js";

const QUOTE_CHUNK = 80;

async function marketJSON(path) {
  const response = await fetch(`${await marketServer()}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`szmd 请求失败 (HTTP ${response.status}): ${path}`);
  }
  return response.json();
}

function encodeSymbols(symbols) {
  return encodeSymbolsList(symbols);
}

function encodeSymbolsList(symbols) {
  return encodeURIComponent((symbols ?? []).join(","));
}

/** Raw szmd snapshots, fetched in bounded batches. */
export async function fetchQuoteSnapshots(symbols) {
  const unique = [...new Set((symbols ?? []).filter((symbol) => typeof symbol === "string" && symbol))];
  const snapshots = [];
  for (let start = 0; start < unique.length; start += QUOTE_CHUNK) {
    const batch = unique.slice(start, start + QUOTE_CHUNK);
    const rows = await marketJSON(`/quotes?codes=${encodeSymbols(batch)}`);
    if (Array.isArray(rows)) snapshots.push(...rows);
  }
  return snapshots;
}

export async function fetchQuoteSnapshot(symbol) {
  const rows = await fetchQuoteSnapshots([symbol]);
  return rows[0] ?? null;
}

export async function fetchKline(symbol) {
  const rows = await marketJSON(`/kline?code=${encodeURIComponent(symbol)}`);
  return Array.isArray(rows) ? rows : [];
}

export async function fetchTicks(symbol) {
  const rows = await marketJSON(`/ticks?code=${encodeURIComponent(symbol)}`);
  return Array.isArray(rows) ? rows : [];
}

/**
 * The finest current-day series szmd can produce for one security: tick
 * history when it is denser, otherwise L1 snapshot sampling.
 * Older szmd builds do not have /intraday; callers should fall back to kline.
 */
export async function fetchIntraday(symbol, maxPoints = 2400) {
  try {
    const data = await marketJSON(
      `/intraday?code=${encodeURIComponent(symbol)}&max_points=${encodeURIComponent(maxPoints)}`,
    );
    if (data && Array.isArray(data.points) && data.points.length > 0) {
      return { source: data.source ?? "unknown", points: data.points };
    }
  } catch (_) {
    // An older szmd returns 404 here; the minute chart remains available.
  }
  return null;
}

export async function fetchSearch(query) {
  const rows = await marketJSON(
    `/search?query=${encodeURIComponent(query)}&limit=20`,
  );
  return Array.isArray(rows) ? rows : [];
}

export function splitSymbol(symbol) {
  const text = String(symbol ?? "").trim().toUpperCase();
  const dot = text.lastIndexOf(".");
  if (dot <= 0) return { code: text, market: "" };
  return { code: text.slice(0, dot), market: text.slice(dot + 1) };
}

export function symbolOf(snapshot) {
  const code = String(snapshot?.code ?? "").trim();
  const market = String(snapshot?.market ?? "").trim().toUpperCase();
  if (!code || !market) return "";
  return `${code}.${market}`;
}

function price(value, places = 3) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(places) : "0.000";
}

function timestampSeconds(value) {
  const millis = Date.parse(String(value ?? ""));
  return Number.isFinite(millis) ? Math.floor(millis / 1000) : undefined;
}

function big(value) {
  try {
    return BigInt(value ?? 0);
  } catch (_) {
    return 0n;
  }
}

/** One quote, in the field vocabulary the existing watchlist UI consumes. */
export function toQuote(snapshot) {
  const symbol = symbolOf(snapshot);
  if (!symbol) return null;
  // A name-only placeholder is useful for a watchlist label but is not a
  // quote; leave the row at its initialized "--" until the feed has data.
  if (snapshot.updated_at === undefined || snapshot.updated_at === "") return null;
  const timestamp = timestampSeconds(snapshot.updated_at);
  const quote = {
    symbol,
    code: snapshot.code,
    market: snapshot.market,
    name: snapshot.name ?? snapshot.code,
    last: price(snapshot.last),
    prevClose: price(snapshot.prev_close),
    open: price(snapshot.open),
    high: price(snapshot.high),
    low: price(snapshot.low),
    volume: big(snapshot.volume),
    turnover: price(snapshot.amount, 2),
    currency: "CNY",
  };
  const limitUp = Number(snapshot.up_limit);
  const limitDown = Number(snapshot.down_limit);
  if (Number.isFinite(limitUp) && limitUp > 0) quote.limitUp = price(limitUp);
  if (Number.isFinite(limitDown) && limitDown > 0) quote.limitDown = price(limitDown);
  if (timestamp !== undefined) quote.timestamp = timestamp;
  return quote;
}

function depthLevel(level, index) {
  return {
    price: price(level?.price),
    volume: big(level?.size),
    position: index + 1,
  };
}

/** The selected instrument's five-level book. */
export function toDepth(snapshot) {
  if (!snapshot) return null;
  const symbol = symbolOf(snapshot);
  if (!symbol) return null;
  return {
    symbol,
    asks: (Array.isArray(snapshot.asks) ? snapshot.asks : []).map(depthLevel),
    bids: (Array.isArray(snapshot.bids) ? snapshot.bids : []).map(depthLevel),
  };
}

function tickTimestamp(time) {
  const text = String(time ?? "").padStart(9, "0");
  const hours = Number(text.slice(0, 2));
  const minutes = Number(text.slice(2, 4));
  const seconds = Number(text.slice(4, 6));
  const millis = Number(text.slice(6, 9));
  if (![hours, minutes, seconds, millis].every(Number.isFinite)) return undefined;
  // Tick.time is exchange wall-clock HHMMSSsss. Convert using the market's
  // fixed UTC+8 offset so the timestamp is still an absolute epoch second.
  const nowSeconds = Math.floor(Date.now() / 1000);
  const marketDay = Math.floor((nowSeconds + 8 * 3600) / 86_400);
  return (
    marketDay * 86_400 -
    8 * 3600 +
    hours * 3600 +
    minutes * 60 +
    seconds +
    millis / 1000
  );
}

/** Recent trades for the selected instrument. */
export function toTrades(ticks) {
  const rows = (Array.isArray(ticks) ? ticks : []).map((tick) => {
    const side = String(tick?.side ?? "").toUpperCase();
    return {
      price: price(tick?.price),
      volume: big(tick?.qty),
      timestamp: tickTimestamp(tick?.time),
      tradeType: side,
      direction: side === "B" ? 2 : side === "S" ? 1 : 0,
      tradeSession: 0,
    };
  });
  return rows;
}

function aggregate(rows, periodMinutes) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const period = Math.max(1, periodMinutes) * 60;
  const buckets = new Map();
  for (const row of rows) {
    const timestamp = Number(row.ts);
    if (!Number.isFinite(timestamp)) continue;
    const key = Math.floor(timestamp / period) * period;
    const candle = buckets.get(key);
    if (!candle) {
      buckets.set(key, {
        timestamp: key,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: Number(row.volume ?? 0),
        tradeSession: 0,
      });
    } else {
      candle.high = Math.max(candle.high, row.high);
      candle.low = Math.min(candle.low, row.low);
      candle.close = row.close;
      candle.volume += Number(row.volume ?? 0);
    }
  }
  return [...buckets.values()].sort((left, right) => left.timestamp - right.timestamp);
}

/**
 * Current-day minute bars in the shape `prepareCandleSeries` accepts.
 * szmd only retains today, so longer windows are naturally partial rather
 * than invented from data we do not have.
 */
export function toCandles(rows, period = 1) {
  if (period === 1000) {
    const daily = aggregate(rows, 24 * 60);
    if (daily.length === 0) return [];
    const all = daily;
    return [
      {
        timestamp: all[0].timestamp,
        open: all[0].open,
        high: Math.max(...all.map((candle) => candle.high)),
        low: Math.min(...all.map((candle) => candle.low)),
        close: all[all.length - 1].close,
        volume: all.reduce((sum, candle) => sum + candle.volume, 0),
        tradeSession: 0,
      },
    ];
  }
  return aggregate(rows, period > 0 ? period : 1).map((candle) => ({
    timestamp: candle.timestamp,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    tradeSession: 0,
  }));
}

export function toIntradayLines(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const timestamp = Number(row.ts);
      if (!Number.isFinite(timestamp)) return null;
      return {
        timestamp,
        price: row.close,
        volume: big(row.volume),
        tradeSession: 0,
      };
    })
    .filter((line) => line !== null);
}

/** /intraday points use unix milliseconds; chart lines use unix seconds. */
export function toIntradayPointLines(points) {
  return (Array.isArray(points) ? points : [])
    .map((point) => {
      const millis = Number(point?.ts);
      const price = Number(point?.price);
      if (!Number.isFinite(millis) || !Number.isFinite(price)) return null;
      return {
        timestamp: Math.floor(millis / 1000),
        price,
        volume: big(point.volume),
        tradeSession: 0,
      };
    })
    .filter((line) => line !== null);
}

/**
 * The symbol lookup behind the add-a-security preview. It asks szmd's master
 * table, which is the same code table the market feed is keyed by.
 */
export async function lookupInstrument(symbol) {
  const { code, market } = splitSymbol(symbol);
  if (!code) return null;
  const requested = market ? `${code}.${market}` : code;
  // An exact quote lookup covers indices and other securities that the
  // search table does not index. It also keeps a typed market suffix binding:
  // 000001.SH must not silently resolve to 000001.SZ.
  try {
    const snapshot = await fetchQuoteSnapshot(requested);
    if (snapshot && (market ? symbolOf(snapshot) === requested : true)) {
      const name = snapshot.name ?? snapshot.code;
      return {
        symbol: symbolOf(snapshot),
        code: snapshot.code,
        name,
        nameCn: name,
        nameEn: name,
        exchange: String(snapshot.market ?? market).toUpperCase(),
        currency: "CNY",
        lotSize: 100,
      };
    }
  } catch (_) {
    // Fall through to the search table when the quote service is unavailable.
  }
  const rows = await fetchSearch(code);
  const match = rows.find(
    (row) =>
      String(row?.code ?? "") === code &&
      (!market || String(row?.market ?? "").toUpperCase() === market),
  ) ?? null;
  if (!match) return null;
  const name = match.name ?? match.code;
  return {
    symbol: `${match.code}.${String(match.market ?? "").toUpperCase()}`,
    code: match.code,
    name,
    nameCn: name,
    nameEn: name,
    exchange: String(match.market ?? "").toUpperCase(),
    currency: "CNY",
    lotSize: 100,
  };
}
