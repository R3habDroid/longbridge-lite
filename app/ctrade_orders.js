// Canonical ctrade orders -> the order vocabulary already used by the
// Longbridge Lite orders page and ticket.

const STATUS = Object.freeze({
  pending_new: "WaitToNew",
  new: "New",
  partially_filled: "PartialFilled",
  pending_cancel: "WaitToCancel",
  filled: "Filled",
  canceled: "Canceled",
  rejected: "Rejected",
  expired: "Expired",
  unknown: "NotReported",
});

function seconds(value) {
  const millis = Date.parse(String(value ?? ""));
  return Number.isFinite(millis) ? String(Math.floor(millis / 1000)) : "";
}

function numberString(value) {
  if (value === undefined || value === null || value === "") return "";
  return String(value);
}

/**
 * Maps one order from `/api/v1/orders` into the row shape `normalizeOrders`
 * expects. The upstream page asks for a Longbridge order ID; ctrade's own
 * order ID is that identity and the same value is accepted by cancel.
 */
export function toLongbridgeOrder(order) {
  const row = order && typeof order === "object" ? order : {};
  const symbol = String(row.instrument ?? row.symbol ?? "");
  const code = symbol.split(".")[0] ?? "";
  const kind = String(row.kind ?? "");
  const orderType = kind === "after_hours_fixed" ? "LO" : kind === "limit" ? "LO" : "MO";
  const side = String(row.side ?? "").toLowerCase() === "sell" ? "Sell" : "Buy";
  const status = STATUS[String(row.status ?? "")] ?? "NotReported";
  return {
    order_id: String(row.id ?? row.broker_order_id ?? ""),
    symbol,
    stock_name: String(row.instrument_name ?? code),
    side,
    order_type: orderType,
    status,
    quantity: numberString(row.qty),
    executed_quantity: numberString(row.filled_qty),
    price: numberString(row.price),
    executed_price: numberString(row.avg_price),
    last_done: numberString(row.avg_price),
    trigger_price: "",
    submitted_quantity: numberString(row.qty),
    submitted_price: numberString(row.price),
    currency: "CNY",
    time_in_force: "Day",
    outside_rth: "",
    tag: String(row.client_order_id ?? ""),
    submitted_at: seconds(row.created_at),
    updated_at: seconds(row.updated_at),
    msg: String(row.reject_reason ?? ""),
    remark: "",
  };
}

export function toLongbridgeOrders(orders) {
  return (Array.isArray(orders) ? orders : []).map(toLongbridgeOrder);
}

export function startedToday(order, now = Date.now()) {
  const created = Number(order?.submitted_at);
  if (!Number.isFinite(created)) return false;
  const today = new Date(now);
  const then = new Date(created * 1000);
  return (
    today.getFullYear() === then.getFullYear() &&
    today.getMonth() === then.getMonth() &&
    today.getDate() === then.getDate()
  );
}
