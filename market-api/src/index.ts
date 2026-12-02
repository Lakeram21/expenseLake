interface Env {
  FINNHUB_API_KEY: string;
  FIREBASE_PROJECT_ID: string;
  OWNER_UID: string;
  ALLOWED_ORIGINS: string;
}

interface FirebaseClaims {
  aud?: unknown;
  auth_time?: unknown;
  exp?: unknown;
  iat?: unknown;
  iss?: unknown;
  sub?: unknown;
  user_id?: unknown;
}

interface FinnhubQuote {
  c?: unknown;
  d?: unknown;
  dp?: unknown;
  pc?: unknown;
  t?: unknown;
}

interface FinnhubCandles {
  c?: unknown;
  s?: unknown;
  t?: unknown;
}

interface CachedKeys {
  expiresAt: number;
  keys: FirebaseSigningKey[];
}

interface FirebaseSigningKey extends JsonWebKey {
  kid?: string;
}

interface CachedQuote {
  expiresAt: number;
  quote: MarketQuote;
}

interface CachedCandles {
  expiresAt: number;
  candles: MarketCandle[];
}

interface MarketQuote {
  ticker: string;
  currentPrice: number;
  change: number;
  changePercent: number;
  previousClose: number;
  quoteTimestamp: number;
  fetchedAt: number;
}

interface MarketCandle {
  timestamp: number;
  close: number;
}

const TICKER_PATTERN = /^[A-Z0-9][A-Z0-9.^-]{0,14}$/;
const KEY_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const QUOTE_CACHE_MS = 60_000;
const MAX_SYMBOLS = 25;
let signingKeys: CachedKeys | undefined;
const quoteCache = new Map<string, CachedQuote>();
const candleCache = new Map<string, CachedCandles>();

function jsonResponse(
  request: Request,
  env: Env,
  body: unknown,
  status = 200,
): Response {
  const origin = request.headers.get("Origin");
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin && allowedOrigins(env).includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Max-Age", "600");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function allowedOrigins(env: Env): string[] {
  return env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);
}

function validConfiguration(env: Env): boolean {
  return Boolean(env.FINNHUB_API_KEY)
    && /^[A-Za-z0-9-]{1,128}$/.test(env.FIREBASE_PROJECT_ID)
    && /^[A-Za-z0-9_-]{1,128}$/.test(env.OWNER_UID)
    && allowedOrigins(env).length > 0
    && !env.FIREBASE_PROJECT_ID.startsWith("SET_")
    && !env.OWNER_UID.startsWith("SET_");
}

function decodeBase64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function decodeJsonSegment<T>(segment: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(segment))) as T;
}

async function getSigningKeys(forceRefresh = false): Promise<FirebaseSigningKey[]> {
  if (!forceRefresh && signingKeys && signingKeys.expiresAt > Date.now()) return signingKeys.keys;
  const response = await fetch(KEY_URL);
  if (!response.ok) throw new Error("Firebase signing keys could not be loaded.");
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("keys" in body) || !Array.isArray(body.keys)) {
    throw new Error("Firebase signing keys response was invalid.");
  }
  const keys = body.keys as FirebaseSigningKey[];
  signingKeys = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
  return keys;
}

async function verifyFirebaseToken(token: string, projectId: string): Promise<string | null> {
  const segments = token.split(".");
  if (segments.length !== 3) return null;

  let header: { alg?: unknown; kid?: unknown };
  let claims: FirebaseClaims;
  try {
    header = decodeJsonSegment(segments[0]);
    claims = decodeJsonSegment(segments[1]);
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

  let jwk: JsonWebKey | undefined;
  try {
    let keys = await getSigningKeys();
    jwk = keys.find((key) => key.kid === header.kid);
    if (!jwk) {
      keys = await getSigningKeys(true);
      jwk = keys.find((key) => key.kid === header.kid);
    }
    if (!jwk) return null;
    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const signatureIsValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBase64Url(segments[2]),
      new TextEncoder().encode(`${segments[0]}.${segments[1]}`),
    );
    if (!signatureIsValid) return null;
  } catch (error) {
    console.error("Firebase token signature verification failed.", error);
    throw new Error("Firebase token verification is temporarily unavailable.");
  }

  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId
    || claims.iss !== `https://securetoken.google.com/${projectId}`
    || typeof claims.sub !== "string"
    || claims.sub.length === 0
    || claims.sub.length > 128
    || claims.user_id !== claims.sub
    || typeof claims.exp !== "number"
    || claims.exp <= now
    || typeof claims.iat !== "number"
    || claims.iat > now + 60
    || typeof claims.auth_time !== "number"
    || claims.auth_time > now + 60) {
    return null;
  }
  return claims.sub;
}

async function authenticatedUid(request: Request, env: Env): Promise<string | null> {
  const authorization = request.headers.get("Authorization");
  const token = authorization?.match(/^Bearer ([^\s]+)$/)?.[1];
  if (!token) return null;
  return verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID);
}

function validTicker(value: string): boolean {
  return TICKER_PATTERN.test(value);
}

function validQuote(value: FinnhubQuote): value is {
  c: number; d: number; dp: number; pc: number; t: number;
} {
  return typeof value.c === "number" && Number.isFinite(value.c) && value.c > 0
    && typeof value.d === "number" && Number.isFinite(value.d)
    && typeof value.dp === "number" && Number.isFinite(value.dp)
    && typeof value.pc === "number" && Number.isFinite(value.pc) && value.pc > 0
    && typeof value.t === "number" && Number.isFinite(value.t) && value.t > 0;
}

async function loadQuote(ticker: string, env: Env): Promise<MarketQuote> {
  const cached = quoteCache.get(ticker);
  if (cached && cached.expiresAt > Date.now()) return cached.quote;

  const query = new URLSearchParams({ symbol: ticker, token: env.FINNHUB_API_KEY });
  const response = await fetch(`https://finnhub.io/api/v1/quote?${query}`);
  if (response.status === 429) throw new Error("Finnhub rate limit reached. Wait a minute and try again.");
  if (!response.ok) throw new Error("Finnhub could not return a quote. Check the symbol and API plan.");
  const value: unknown = await response.json();
  if (!value || typeof value !== "object" || !validQuote(value)) {
    throw new Error(`Finnhub returned no valid quote for ${ticker}.`);
  }
  const quote = {
    ticker,
    currentPrice: value.c,
    change: value.d,
    changePercent: value.dp,
    previousClose: value.pc,
    quoteTimestamp: value.t,
    fetchedAt: Math.floor(Date.now() / 1000),
  };
  quoteCache.set(ticker, { quote, expiresAt: Date.now() + QUOTE_CACHE_MS });
  return quote;
}

function candleWindow(range: string, now: Date): { from: number; resolution: string } | null {
  const end = Math.floor(now.getTime() / 1000);
  const daysByRange: Record<string, number> = {
    "1D": 1,
    "1W": 7,
    "1M": 31,
    "6M": 183,
    "1Y": 366,
    "5Y": 1826,
    MAX: 3650,
  };
  const resolutionByRange: Record<string, string> = {
    "1D": "5",
    "1W": "30",
    "1M": "D",
    "6M": "D",
    YTD: "D",
    "1Y": "W",
    "5Y": "M",
    MAX: "M",
  };
  const days = daysByRange[range];
  const resolution = resolutionByRange[range];
  if (!resolution) return null;
  if (range === "YTD") {
    const yearStart = Math.floor(Date.UTC(now.getUTCFullYear(), 0, 1) / 1000);
    return { from: yearStart, resolution };
  }
  return days ? { from: end - days * 86_400, resolution } : null;
}

function validCandles(value: FinnhubCandles): value is { c: number[]; s: string; t: number[] } {
  return value.s === "ok" && Array.isArray(value.c) && Array.isArray(value.t)
    && value.c.length === value.t.length
    && value.c.every((close) => typeof close === "number" && Number.isFinite(close) && close > 0)
    && value.t.every((timestamp) => typeof timestamp === "number" && Number.isFinite(timestamp));
}

async function loadCandles(ticker: string, range: string, env: Env): Promise<MarketCandle[]> {
  const cacheKey = `${ticker}:${range}`;
  const cached = candleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.candles;
  const window = candleWindow(range, new Date());
  if (!window) throw new Error("Choose a valid chart range.");
  const query = new URLSearchParams({
    symbol: ticker,
    resolution: window.resolution,
    from: String(window.from),
    to: String(Math.floor(Date.now() / 1000)),
    token: env.FINNHUB_API_KEY,
  });
  const response = await fetch(`https://finnhub.io/api/v1/stock/candle?${query}`);
  if (response.status === 429) throw new Error("Finnhub rate limit reached. Wait a minute and try again.");
  if (response.status === 403) {
    throw new Error("Finnhub denied access to historical candles. Check that your API plan includes stock candle data.");
  }
  if (response.status === 401) {
    throw new Error("Finnhub rejected the API key. Update the FINNHUB_API_KEY Worker secret.");
  }
  if (!response.ok) throw new Error("Finnhub could not return price history for this symbol.");
  const value: unknown = await response.json();
  if (value && typeof value === "object" && "s" in value && value.s === "no_data") {
    candleCache.set(cacheKey, { candles: [], expiresAt: Date.now() + 5 * 60_000 });
    return [];
  }
  if (!value || typeof value !== "object" || !validCandles(value)) {
    throw new Error("Finnhub returned invalid price history.");
  }
  const candles = value.t.map((timestamp, index) => ({ timestamp, close: value.c[index] }));
  candleCache.set(cacheKey, {
    candles,
    expiresAt: Date.now() + (range === "1D" ? 60_000 : 5 * 60_000),
  });
  return candles;
}

async function mapInBatches<T, R>(values: T[], batchSize: number, mapper: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let index = 0; index < values.length; index += batchSize) {
    results.push(...await Promise.all(values.slice(index, index + batchSize).map(mapper)));
  }
  return results;
}

export function isValidTicker(value: string): boolean {
  return validTicker(value);
}

export function historyWindow(range: string, now = new Date()): { from: number; resolution: string } | null {
  return candleWindow(range, now);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    if (origin && !allowedOrigins(env).includes(origin)) {
      return jsonResponse(request, env, { error: "This app origin is not allowed." }, 403);
    }
    if (request.method === "OPTIONS") {
      if (!origin) return jsonResponse(request, env, { error: "An allowed app origin is required." }, 403);
      return jsonResponse(request, env, {});
    }
    if (!validConfiguration(env)) {
      return jsonResponse(request, env, { error: "Market data service is not fully configured." }, 503);
    }

    let uid: string | null;
    try {
      uid = await authenticatedUid(request, env);
    } catch (error) {
      console.error("Could not verify Firebase user.", error);
      return jsonResponse(request, env, { error: "Sign-in verification is temporarily unavailable." }, 503);
    }
    if (!uid) return jsonResponse(request, env, { error: "Sign in to view your portfolio." }, 401);
    if (uid !== env.OWNER_UID) {
      return jsonResponse(request, env, { error: "This private portfolio is not available to this account." }, 403);
    }

    const url = new URL(request.url);
    if (url.pathname === "/api/quotes" && request.method === "POST") {
      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(request, env, { error: "Request body must be valid JSON." }, 400);
      }
      if (!payload || typeof payload !== "object" || !("symbols" in payload)
        || !Array.isArray(payload.symbols) || payload.symbols.length === 0
        || payload.symbols.length > MAX_SYMBOLS
        || !payload.symbols.every((symbol) => typeof symbol === "string" && validTicker(symbol))) {
        return jsonResponse(request, env, { error: `Provide between 1 and ${MAX_SYMBOLS} valid ticker symbols.` }, 400);
      }
      try {
        const symbols = [...new Set((payload.symbols as string[]).map((symbol) => symbol.toUpperCase()))];
        const quotes = await mapInBatches(symbols, 5, (symbol) => loadQuote(symbol, env));
        return jsonResponse(request, env, { quotes });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Market quotes could not be loaded.";
        return jsonResponse(request, env, { error: message }, message.includes("rate limit") ? 429 : 502);
      }
    }

    if (url.pathname === "/api/candles" && request.method === "GET") {
      const ticker = url.searchParams.get("symbol")?.toUpperCase() ?? "";
      const range = url.searchParams.get("range") ?? "";
      if (!validTicker(ticker)) return jsonResponse(request, env, { error: "Enter a valid ticker symbol." }, 400);
      try {
        return jsonResponse(request, env, { ticker, range, candles: await loadCandles(ticker, range, env) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Price history could not be loaded.";
        return jsonResponse(request, env, { error: message }, message.includes("rate limit") ? 429 : 502);
      }
    }

    return jsonResponse(request, env, { error: "Not found." }, 404);
  },
};
