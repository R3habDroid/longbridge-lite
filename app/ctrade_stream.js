// Polling replacement for Longbridge Lite's WebSocket quote stream.
//
// The UI consumes the same stream object (start/stop, quotes, depth, trades,
// chart queries); only the transport changes. szmd is already the market
// service the ctrade TUI uses, and polling it keeps the fork's data layer
// aligned with that service rather than introducing a Longbridge-compatible
// gateway.

import { context } from "./context.js";
import {
  fetchIntraday,
  fetchKline,
  fetchQuoteSnapshot,
  fetchQuoteSnapshots,
  fetchTicks,
  lookupInstrument,
  toCandles,
  toDepth,
  toIntradayPointLines,
  toIntradayLines,
  toQuote,
  toTrades,
} from "./ctrade_market.js";

const QUOTE_POLL_MS = 2_000;
const DETAIL_POLL_MS = 2_000;

function cancel(handle) {
  if (handle && typeof handle.cancel === "function") handle.cancel();
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

export function createQuoteStream(options) {
  if (!options || typeof options !== "object") throw new TypeError("options must be an object");
  const onQuote = options.onQuote ?? (() => {});
  const onDepth = options.onDepth ?? (() => {});
  const onTrades = options.onTrades ?? (() => {});
  const onDetailError = options.onDetailError ?? (() => {});
  const onStatus = options.onStatus ?? (() => {});

  const timers = () => context().timer;
  let watched = [...new Set((options.symbols ?? []).filter((symbol) => typeof symbol === "string" && symbol))];
  let stopped = true;
  let quoteTimer = null;
  let detailTimer = null;
  let quoteBusy = false;
  let detailBusy = false;
  let selectedDetail = null;
  let selectedGeneration = null;
  let lastStatus = "";

  function emitStatus(state, extra = {}) {
    lastStatus = state;
    try {
      onStatus({ state, ...extra });
    } catch (_) {
      // A status callback must not take the poller down.
    }
  }

  async function pollQuotes(symbols = watched) {
    if (stopped || quoteBusy || symbols.length === 0) return false;
    quoteBusy = true;
    try {
      const snapshots = await fetchQuoteSnapshots(symbols);
      if (stopped) return false;
      for (const snapshot of snapshots) {
        const quote = toQuote(snapshot);
        if (quote) onQuote(quote);
      }
      if (lastStatus !== "connected") emitStatus("connected");
      return true;
    } catch (error) {
      if (!stopped) emitStatus("reconnecting", { error: errorText(error) });
      return false;
    } finally {
      quoteBusy = false;
    }
  }

  async function pollDetail() {
    if (stopped || detailBusy || !selectedDetail) return;
    const symbol = selectedDetail;
    const generation = selectedGeneration;
    detailBusy = true;
    try {
      const [snapshot, ticks] = await Promise.all([
        fetchQuoteSnapshot(symbol),
        fetchTicks(symbol),
      ]);
      if (stopped || selectedDetail !== symbol || selectedGeneration !== generation) return;
      onDepth(toDepth(snapshot) ?? { symbol, asks: [], bids: [] }, generation);
      onTrades({ symbol, trades: toTrades(ticks) }, generation);
    } catch (error) {
      if (!stopped && selectedDetail === symbol && selectedGeneration === generation) {
        try {
          onDetailError({ symbol, generation, error: errorText(error) });
        } catch (_) {
          // The poller continues on the next interval.
        }
      }
    } finally {
      detailBusy = false;
    }
  }

  function schedule() {
    cancel(quoteTimer);
    cancel(detailTimer);
    quoteTimer = timers().every(QUOTE_POLL_MS, () => {
      pollQuotes();
    });
    detailTimer = timers().every(DETAIL_POLL_MS, () => {
      pollDetail();
    });
  }

  return {
    async start() {
      if (!stopped) return;
      stopped = false;
      emitStatus("connecting");
      await pollQuotes();
      if (stopped) return;
      schedule();
      if (selectedDetail) await pollDetail();
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      cancel(quoteTimer);
      cancel(detailTimer);
      quoteTimer = null;
      detailTimer = null;
      emitStatus("stopped");
    },

    async queryIntraday({ symbol }) {
      const [rows, intraday] = await Promise.all([fetchKline(symbol), fetchIntraday(symbol)]);
      const minuteLines = toIntradayLines(rows);
      if (intraday) {
        const fineLines = toIntradayPointLines(intraday.points);
        if (fineLines.length > 0) {
          // A restarted or capped szmd may only hold the recent part of the
          // session. Keep the minute history before that point so the chart
          // still covers the whole current day.
          const cutoff = Math.floor(fineLines[0].timestamp / 60) * 60;
          return {
            symbol,
            lines: [...minuteLines.filter((line) => line.timestamp < cutoff), ...fineLines],
          };
        }
      }
      return { symbol, lines: minuteLines };
    },

    async queryCandlesticks({ symbol, period = 1 }) {
      const rows = await fetchKline(symbol);
      const numericPeriod = Number(period);
      return {
        symbol,
        candlesticks: toCandles(rows, Number.isFinite(numericPeriod) ? numericPeriod : 1),
      };
    },

    async queryStaticInfo(wanted) {
      const symbols = Array.isArray(wanted) ? wanted : [];
      const infos = await Promise.all(symbols.map((symbol) => lookupInstrument(symbol)));
      return infos.filter((info) => info !== null);
    },

    async queryQuotes(wanted) {
      const symbols = Array.isArray(wanted) ? wanted : [];
      const snapshots = await fetchQuoteSnapshots(symbols);
      return snapshots.map(toQuote).filter((quote) => quote !== null);
    },

    async queryDepth(symbol) {
      const snapshot = await fetchQuoteSnapshot(symbol);
      return toDepth(snapshot) ?? { symbol, asks: [], bids: [] };
    },

    async queryTrades(symbol) {
      const ticks = await fetchTicks(symbol);
      return { symbol, trades: toTrades(ticks) };
    },

    async watchSymbols(added) {
      const fresh = (Array.isArray(added) ? added : []).filter(
        (symbol) => typeof symbol === "string" && symbol && !watched.includes(symbol),
      );
      if (fresh.length === 0) return;
      watched = [...watched, ...fresh];
      if (!stopped) {
        // A watchlist addition changes one row. Re-reading every holding (an
        // account can carry hundreds) at this moment would fight the chart and
        // detail reads that follow the add; the regular timer picks up the
        // background set on its own cadence.
        await pollQuotes(fresh);
      }
    },

    async unwatchSymbols(dropped) {
      const drop = new Set(Array.isArray(dropped) ? dropped : []);
      watched = watched.filter((symbol) => !drop.has(symbol));
    },

    selectDetailSymbol(symbol, generation) {
      const next = typeof symbol === "string" && symbol ? symbol : null;
      const nextGeneration = generation ?? selectedGeneration;
      if (next === selectedDetail && nextGeneration === selectedGeneration) return Promise.resolve();
      selectedDetail = next;
      selectedGeneration = nextGeneration;
      // The selection itself can arrive from an ephemeral dialog's task.
      // Starting fetch() here would tie the request to that dialog, and
      // closing the dialog cancels it with its promise left pending. The
      // stream's own timer owns the detail read and is already live.
      return Promise.resolve();
    },
  };
}
