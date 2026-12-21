// Order-change polling for cli-server.
//
// Longbridge Lite receives order changes from a second WebSocket. ctrade
// exposes the same facts through its REST order list, so this keeps the same
// stream object and callbacks while polling that list. The baseline is silent:
// the orders page reads the current list itself, and only later changes are
// pushed into it.

import { context } from "./context.js";
import { accessToken, currentServer } from "./ctrade_auth.js";
import { startedToday, toLongbridgeOrder } from "./ctrade_orders.js";

const POLL_MS = 3_000;

function cancel(handle) {
  if (handle && typeof handle.cancel === "function") handle.cancel();
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

async function fetchOrders() {
  const token = await accessToken();
  const server = await currentServer();
  const response = await fetch(`${server}/api/v1/orders?limit=500`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) throw new Error(`读取委托失败 (HTTP ${response.status})`);
  const payload = await response.json();
  const raw = Array.isArray(payload?.orders) ? payload.orders : [];
  return raw.map(toLongbridgeOrder).filter((order) => startedToday(order));
}

export function createTradeStream(options) {
  if (!options || typeof options !== "object") throw new TypeError("options must be an object");
  const onOrder = options.onOrder ?? (() => {});
  const onStatus = options.onStatus ?? (() => {});
  let timer = null;
  let stopped = true;
  let busy = false;
  let baseline = null;
  let lastStatus = "";

  function emitStatus(state, detail) {
    lastStatus = state;
    try {
      onStatus(state, detail);
    } catch (_) {
      // Status is diagnostic only.
    }
  }

  async function poll() {
    if (stopped || busy) return;
    busy = true;
    try {
      const rows = await fetchOrders();
      if (stopped) return;
      const next = new Map();
      for (const row of rows) next.set(row.order_id, JSON.stringify(row));
      if (baseline === null) {
        baseline = next;
      } else {
        for (const row of rows) {
          const key = row.order_id;
          if (!key) continue;
          if (baseline.get(key) === next.get(key)) continue;
          try {
            onOrder(row);
          } catch (_) {
            emitStatus("callback_error", { error: "order callback failed" });
          }
        }
        baseline = next;
      }
      if (lastStatus !== "connected") emitStatus("connected");
    } catch (error) {
      if (!stopped) emitStatus("reconnecting", { error: errorText(error) });
    } finally {
      busy = false;
    }
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      const timers = context().timer;
      poll();
      timer = timers.every(POLL_MS, () => {
        poll();
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      cancel(timer);
      timer = null;
    },
  };
}
