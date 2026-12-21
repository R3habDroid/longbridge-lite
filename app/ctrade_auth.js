// ctrade session and login boundary.
//
// The upstream application is built around Longbridge OAuth. This fork keeps
// the same application shell, but authentication belongs to ctrade: a broker
// account logs in through cli-server and the server-issued session token is
// the only credential the UI retains. The token is stored in the shell's
// localStorage under a key of its own so a Longbridge session left by the
// original application can never be mistaken for a ctrade session.

import { readFile } from "fs/promises";

const TOKEN_STORE_KEY = "ctrade.session.v1";
const DEFAULT_SERVER = "http://172.20.2.4:8866";
// The released gpui-shell host this trial builds against predates os.homedir()
// and ${homeDir} placeholders. The installer's account on the test machine is
// claude; a rebuilt host can switch this to ${homeDir} without changing the
// rest of the data layer.
const CTRADE_DIR = "/home/claude/.ctrade";
const SESSION_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;

export function normalizeServer(value) {
  return String(value ?? "")
    .trim()
    .replace(/\/+$/, "");
}

/**
 * The server installed by the ctrade installer, or the test deployment when
 * that file is absent. Reading the same file as the ctrade CLI keeps both
 * clients pointed at one address.
 */
export async function defaultServer() {
  try {
    const stored = await readFile(`${CTRADE_DIR}/server`, "utf8");
    const server = normalizeServer(stored);
    if (server) return server;
  } catch (_) {
    // The installer file is optional for a development checkout.
  }
  return DEFAULT_SERVER;
}

function tokensFromStore(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.accessToken !== "string" || value.accessToken === "") return null;
  return value;
}

/** @returns {{ accessToken: string, server?: string } | null} */
export function loadTokens() {
  const saved = localStorage.getItem(TOKEN_STORE_KEY);
  if (saved === null) return null;
  try {
    return tokensFromStore(JSON.parse(saved));
  } catch (_) {
    return null;
  }
}

export async function saveTokens(tokens) {
  localStorage.setItem(TOKEN_STORE_KEY, JSON.stringify(tokens));
  await localStorage.flush();
}

/**
 * Drops the local session and asks cli-server to close it. Logout is
 * best-effort: the local token is gone even when the server cannot be reached.
 */
export async function clearTokens() {
  const tokens = loadTokens();
  localStorage.removeItem(TOKEN_STORE_KEY);
  await localStorage.flush();
  if (!tokens || !tokens.accessToken) return;
  try {
    const server = normalizeServer(tokens.server) || (await defaultServer());
    await fetch(`${server}/api/v1/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
  } catch (_) {
    // Keeping a server-side session alive is preferable to blocking sign-out.
  }
}

export async function accessToken() {
  const tokens = loadTokens();
  if (!tokens) throw new Error("请先登录 ctrade 柜台账号");
  return tokens.accessToken;
}

export async function currentServer() {
  const tokens = loadTokens();
  return normalizeServer(tokens?.server) || (await defaultServer());
}

/** szmd lives on the same host as cli-server, one port up. */
export function marketServerFor(server) {
  return normalizeServer(server).replace(":8866", ":8867");
}

export async function marketServer() {
  return marketServerFor(await currentServer());
}

function serverErrorMessage(json, fallback) {
  const error = json && typeof json === "object" ? json.error : null;
  if (error && typeof error === "object" && typeof error.message === "string") return error.message;
  if (typeof error === "string") return error;
  if (json && typeof json === "object" && typeof json.message === "string") return json.message;
  return fallback;
}

async function postJSON(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {
    json = null;
  }
  if (!response.ok) {
    throw new Error(serverErrorMessage(json, `登录失败 (HTTP ${response.status})`));
  }
  return json;
}

/**
 * Logs in through the same canonical endpoint the ctrade CLI uses.
 *
 * @param {{ broker: string, loginId: string, password: string, server?: string }} input
 */
export async function login(input) {
  const server = normalizeServer(input?.server) || (await defaultServer());
  const broker = String(input?.broker ?? "").trim();
  const loginId = String(input?.loginId ?? "").trim();
  const password = String(input?.password ?? "");
  if (!broker) throw new Error("请选择柜台");
  if (!loginId) throw new Error("请输入客户代码");
  if (!password) throw new Error("请输入交易密码");

  const json = await postJSON(`${server}/api/v1/auth/login`, {
    broker,
    method: "customer",
    login_id: loginId,
    password,
  });
  if (!json || typeof json.token !== "string" || json.token === "") {
    throw new Error("登录响应缺少会话 token");
  }
  const tokens = {
    accessToken: json.token,
    refreshToken: "",
    expiresAt: Date.now() + SESSION_LIFETIME_MS,
    server,
    broker: json.session?.broker?.id ?? broker,
    customerId: json.session?.account?.customer_id ?? loginId,
    fundId: json.session?.account?.key?.fund_id ?? "",
  };
  await saveTokens(tokens);
  return tokens;
}
