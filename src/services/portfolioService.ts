import {
  collection, deleteDoc, doc, getDocs, runTransaction, serverTimestamp, writeBatch,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import { db } from "../lib/firebase";
import { isValidExpenseDate, localDateString } from "../lib/dates";
import { positionAfterPurchase } from "../lib/portfolio";
import type { MarketCandle, MarketQuote, PortfolioHolding, PortfolioPurchase } from "../types";

const MAX_HOLDINGS = 25;
const MAX_SHARES = 1_000_000;
const MAX_PRICE = 1_000_000;
const TICKER_PATTERN = /^[A-Z0-9][A-Z0-9.^-]{0,14}$/;
const HISTORY_RANGES = ["1D", "1W", "1M", "6M", "YTD", "1Y", "5Y", "MAX"] as const;
export type HistoryRange = typeof HISTORY_RANGES[number];

function database() {
  if (!db) throw new Error("Firebase is not configured.");
  return db;
}

function marketApiUrl(): string {
  const url = import.meta.env.VITE_MARKET_API_URL?.trim().replace(/\/+$/, "");
  if (!url) throw new Error("Market data service is not configured yet.");
  return url;
}

async function authenticatedRequest(user: User, path: string, init?: RequestInit): Promise<Response> {
  const token = await user.getIdToken();
  return fetch(`${marketApiUrl()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  const result: unknown = await response.json().catch(() => null);
  if (result && typeof result === "object" && "error" in result
    && typeof result.error === "string" && result.error.length > 0) {
    return result.error;
  }
  return fallback;
}

export async function listPortfolioHoldings(uid: string): Promise<PortfolioHolding[]> {
  const snapshot = await getDocs(collection(database(), "users", uid, "marketHoldings"));
  return snapshot.docs.map((item) => {
    const data = item.data();
    return {
      ticker: data.ticker,
      shares: data.shares,
      averageCostPerShare: data.averageCostPerShare ?? null,
      trackedShares: data.trackedShares ?? (data.averageCostPerShare == null ? 0 : data.shares),
      totalCostBasis: data.totalCostBasis
        ?? (data.averageCostPerShare == null ? 0 : data.averageCostPerShare * data.shares),
      createdAt: data.createdAt?.toDate?.() ?? new Date(),
      updatedAt: data.updatedAt?.toDate?.() ?? new Date(),
    } satisfies PortfolioHolding;
  }).sort((a, b) => a.ticker.localeCompare(b.ticker));
}

function validPurchaseInput(input: { ticker: string; shares: number; pricePerShare: number; purchaseDate: string }) {
  const ticker = input.ticker.trim().toUpperCase();
  if (!TICKER_PATTERN.test(ticker)) throw new Error("Enter a valid ticker symbol.");
  if (!Number.isFinite(input.shares) || input.shares <= 0 || input.shares > MAX_SHARES
    || Number(input.shares.toFixed(6)) !== input.shares) {
    throw new Error("Shares must be greater than zero, no more than 1,000,000, and have at most 6 decimal places.");
  }
  if (!Number.isFinite(input.pricePerShare) || input.pricePerShare <= 0 || input.pricePerShare > MAX_PRICE) {
    throw new Error("Enter a valid purchase price per share.");
  }
  if (!isValidExpenseDate(input.purchaseDate)) throw new Error("Choose a valid purchase date.");
  if (input.purchaseDate > localDateString()) throw new Error("Purchase date cannot be in the future.");
  return ticker;
}

export async function buyPortfolioShares(
  uid: string,
  input: { ticker: string; shares: number; pricePerShare: number; purchaseDate: string },
): Promise<void> {
  const ticker = validPurchaseInput(input);
  const firestore = database();
  const holdingRef = doc(firestore, "users", uid, "marketHoldings", ticker);
  const purchaseRef = doc(collection(holdingRef, "purchases"));
  const existingHoldings = await listPortfolioHoldings(uid);
  if (existingHoldings.length >= MAX_HOLDINGS
    && !existingHoldings.some((holding) => holding.ticker === ticker)) {
    throw new Error(`You can track up to ${MAX_HOLDINGS} tickers.`);
  }

  await runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(holdingRef);
    const previous = snapshot.data();
    const position = positionAfterPurchase(previous ? {
      shares: previous.shares,
      averageCostPerShare: previous.averageCostPerShare ?? null,
      trackedShares: previous.trackedShares,
      totalCostBasis: previous.totalCostBasis,
    } : null, input);

    if (position.shares > MAX_SHARES || position.trackedShares > position.shares) {
      throw new Error("This purchase would exceed the maximum position size.");
    }

    transaction.set(holdingRef, {
      ticker,
      ...position,
      createdAt: previous?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    transaction.set(purchaseRef, {
      ticker,
      shares: input.shares,
      pricePerShare: input.pricePerShare,
      purchaseDate: input.purchaseDate,
      createdAt: serverTimestamp(),
    });
  });
}

export async function listPortfolioPurchases(uid: string, tickers?: string[]): Promise<PortfolioPurchase[]> {
  const firestore = database();
  const holdings = tickers
    ? tickers.map((ticker) => ({ ticker }))
    : await listPortfolioHoldings(uid);
  const results = await Promise.all(holdings.map(async (holding) => {
    const snapshot = await getDocs(collection(firestore, "users", uid, "marketHoldings", holding.ticker, "purchases"));
    return snapshot.docs.map((item) => {
      const data = item.data();
      return {
        id: item.id,
        ticker: data.ticker,
        shares: data.shares,
        pricePerShare: data.pricePerShare,
        purchaseDate: data.purchaseDate,
        createdAt: data.createdAt?.toDate?.() ?? new Date(),
      } satisfies PortfolioPurchase;
    });
  }));
  return results.flat().sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || b.createdAt.getTime() - a.createdAt.getTime());
}

export async function deletePortfolioHolding(uid: string, ticker: string): Promise<void> {
  const firestore = database();
  const holdingRef = doc(firestore, "users", uid, "marketHoldings", ticker);
  const purchases = await getDocs(collection(holdingRef, "purchases"));
  const purchaseRefs = purchases.docs.map((purchase) => purchase.ref);
  for (let index = 0; index < purchaseRefs.length; index += 499) {
    const batch = writeBatch(firestore);
    for (const purchaseRef of purchaseRefs.slice(index, index + 499)) batch.delete(purchaseRef);
    if (index + 499 >= purchaseRefs.length) batch.delete(holdingRef);
    await batch.commit();
  }
  if (purchaseRefs.length === 0) await deleteDoc(holdingRef);
}

export async function fetchPortfolioQuotes(user: User, tickers: string[]): Promise<MarketQuote[]> {
  const response = await authenticatedRequest(user, "/api/quotes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ symbols: tickers }),
  });
  if (!response.ok) throw new Error(await readApiError(response, "Couldn't load market quotes."));
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("quotes" in result) || !Array.isArray(result.quotes)) {
    throw new Error("Market data service returned an invalid quote response.");
  }
  return result.quotes as MarketQuote[];
}

export async function fetchPortfolioCandles(
  user: User,
  ticker: string,
  range: HistoryRange,
): Promise<MarketCandle[]> {
  const query = new URLSearchParams({ symbol: ticker, range });
  const response = await authenticatedRequest(user, `/api/candles?${query}`);
  if (!response.ok) throw new Error(await readApiError(response, `Couldn't load ${ticker} price history.`));
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("candles" in result) || !Array.isArray(result.candles)) {
    throw new Error("Market data service returned invalid price history.");
  }
  return result.candles as MarketCandle[];
}

export { HISTORY_RANGES };
