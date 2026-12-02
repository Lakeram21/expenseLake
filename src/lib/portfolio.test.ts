import { describe, expect, it } from "vitest";
import {
  holdingGainHistory, holdingGainLoss, holdingHistory, portfolioGainHistory, portfolioHistory,
  positionAfterPurchase,
} from "./portfolio";
import type { MarketCandle, MarketQuote, PortfolioHolding, PortfolioPurchase } from "../types";

const holding: PortfolioHolding = {
  ticker: "VTI",
  shares: 5,
  averageCostPerShare: 112,
  trackedShares: 5,
  totalCostBasis: 560,
  createdAt: new Date("2026-06-02T00:00:00.000Z"),
  updatedAt: new Date("2026-06-04T00:00:00.000Z"),
};

const purchases: PortfolioPurchase[] = [
  {
    id: "buy-two",
    ticker: "VTI",
    shares: 3,
    pricePerShare: 120,
    purchaseDate: "2026-06-04",
    createdAt: new Date("2026-06-04T12:00:00.000Z"),
  },
  {
    id: "buy-one",
    ticker: "VTI",
    shares: 2,
    pricePerShare: 100,
    purchaseDate: "2026-06-02",
    createdAt: new Date("2026-06-02T12:00:00.000Z"),
  },
];

const candles: MarketCandle[] = [
  { timestamp: Date.parse("2026-06-01T00:00:00.000Z") / 1000, close: 90 },
  { timestamp: Date.parse("2026-06-02T00:00:00.000Z") / 1000, close: 110 },
  { timestamp: Date.parse("2026-06-03T00:00:00.000Z") / 1000, close: 115 },
  { timestamp: Date.parse("2026-06-04T00:00:00.000Z") / 1000, close: 130 },
];

describe("private portfolio purchase performance", () => {
  it("adds a buy using the weighted average cost basis", () => {
    expect(positionAfterPurchase(holding, { shares: 2, pricePerShare: 310 })).toEqual({
      shares: 7,
      trackedShares: 7,
      totalCostBasis: 1180,
      averageCostPerShare: 1180 / 7,
    });
  });

  it("does not imply a cost basis for legacy shares whose purchase cost is unknown", () => {
    expect(positionAfterPurchase({
      shares: 4,
      averageCostPerShare: null,
      trackedShares: 0,
      totalCostBasis: 0,
    }, { shares: 2, pricePerShare: 310 })).toEqual({
      shares: 6,
      trackedShares: 2,
      totalCostBasis: 620,
      averageCostPerShare: null,
    });
  });

  it("uses each purchase date to calculate historical portfolio shares and market value", () => {
    expect(portfolioHistory([holding], purchases, { VTI: candles })).toEqual([
      { timestamp: candles[1].timestamp, value: 220 },
      { timestamp: candles[2].timestamp, value: 230 },
      { timestamp: candles[3].timestamp, value: 650 },
    ]);
  });

  it("builds the selected ticker history from dated purchases", () => {
    expect(holdingHistory(holding, purchases, candles)).toEqual([
      { timestamp: candles[1].timestamp, value: 220 },
      { timestamp: candles[2].timestamp, value: 230 },
      { timestamp: candles[3].timestamp, value: 650 },
    ]);
  });

  it("calculates gain/loss over time after each dated purchase", () => {
    const expected = [
      { timestamp: candles[1].timestamp, value: 20 },
      { timestamp: candles[2].timestamp, value: 30 },
      { timestamp: candles[3].timestamp, value: 90 },
    ];
    expect(portfolioGainHistory([holding], purchases, { VTI: candles })).toEqual(expected);
    expect(holdingGainHistory(holding, purchases, candles)).toEqual(expected);
  });

  it("calculates gain or loss only for shares with a tracked purchase cost", () => {
    const quote: MarketQuote = {
      ticker: "VTI",
      currentPrice: 300,
      change: 1,
      changePercent: 0.33,
      previousClose: 299,
      quoteTimestamp: 1_800_000_000,
      fetchedAt: 1_800_000_001,
    };
    expect(holdingGainLoss(holding, quote)).toBe(940);
    expect(holdingGainLoss({ ...holding, trackedShares: 0, totalCostBasis: 0 }, quote)).toBeNull();
  });
});
