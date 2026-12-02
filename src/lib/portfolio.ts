import type { MarketCandle, MarketQuote, PortfolioHolding, PortfolioPurchase } from "../types";

export function positionAfterPurchase(
  existing: Pick<PortfolioHolding, "shares" | "averageCostPerShare" | "trackedShares" | "totalCostBasis"> | null,
  purchase: { shares: number; pricePerShare: number },
) {
  const previousShares = existing?.shares ?? 0;
  const previousTrackedShares = existing?.trackedShares
    ?? (existing?.averageCostPerShare == null ? 0 : previousShares);
  const previousCostBasis = existing?.totalCostBasis
    ?? (existing?.averageCostPerShare == null ? 0 : existing.averageCostPerShare * previousShares);
  const shares = previousShares + purchase.shares;
  const trackedShares = previousTrackedShares + purchase.shares;
  const totalCostBasis = previousCostBasis + purchase.shares * purchase.pricePerShare;

  return {
    shares,
    trackedShares,
    totalCostBasis,
    averageCostPerShare: trackedShares === shares ? totalCostBasis / trackedShares : null,
  };
}

export function trackedCostShares(holding: PortfolioHolding): number {
  return holding.trackedShares ?? (holding.averageCostPerShare === null ? 0 : holding.shares);
}

export function trackedCostBasis(holding: PortfolioHolding): number {
  return holding.totalCostBasis
    ?? (holding.averageCostPerShare === null ? 0 : holding.averageCostPerShare * holding.shares);
}

export function holdingGainLoss(holding: PortfolioHolding, quote: MarketQuote): number | null {
  const sharesWithCost = trackedCostShares(holding);
  if (sharesWithCost === 0) return null;
  return quote.currentPrice * sharesWithCost - trackedCostBasis(holding);
}

function portfolioHistoryByType(
  holdings: PortfolioHolding[],
  purchases: PortfolioPurchase[],
  history: Record<string, MarketCandle[]>,
  type: "market-value" | "gain-loss",
): { timestamp: number; value: number }[] {
  const purchasesByTicker = new Map<string, PortfolioPurchase[]>();
  for (const purchase of purchases) {
    const group = purchasesByTicker.get(purchase.ticker) ?? [];
    group.push(purchase);
    purchasesByTicker.set(purchase.ticker, group);
  }
  for (const tickerPurchases of purchasesByTicker.values()) {
    tickerPurchases.sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate)
      || a.createdAt.getTime() - b.createdAt.getTime());
  }

  const timestamps = [...new Set(Object.values(history).flatMap((candles) => candles.map((candle) => candle.timestamp)))]
    .sort((a, b) => a - b);
  const candleIndexes = new Map<string, number>();
  const lastPrices = new Map<string, number>();
  const boughtShares = new Map<string, number>();
  const boughtCost = new Map<string, number>();
  const purchasesApplied = new Map<string, number>();
  const result: { timestamp: number; value: number }[] = [];

  for (const timestamp of timestamps) {
    const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
    let value = 0;
    let hasTrackedValue = false;
    for (const holding of holdings) {
      const candles = history[holding.ticker] ?? [];
      let index = candleIndexes.get(holding.ticker) ?? 0;
      while (index < candles.length && candles[index].timestamp <= timestamp) {
        lastPrices.set(holding.ticker, candles[index].close);
        index += 1;
      }
      candleIndexes.set(holding.ticker, index);

      const tickerPurchases = purchasesByTicker.get(holding.ticker) ?? [];
      let purchaseIndex = purchasesApplied.get(holding.ticker) ?? 0;
      let sharesBought = boughtShares.get(holding.ticker) ?? 0;
      let costBought = boughtCost.get(holding.ticker) ?? 0;
      while (purchaseIndex < tickerPurchases.length && tickerPurchases[purchaseIndex].purchaseDate <= date) {
        sharesBought += tickerPurchases[purchaseIndex].shares;
        costBought += tickerPurchases[purchaseIndex].shares * tickerPurchases[purchaseIndex].pricePerShare;
        purchaseIndex += 1;
      }
      purchasesApplied.set(holding.ticker, purchaseIndex);
      boughtShares.set(holding.ticker, sharesBought);
      boughtCost.set(holding.ticker, costBought);

      const allPurchaseShares = tickerPurchases.reduce((total, purchase) => total + purchase.shares, 0);
      const initialShares = Math.max(0, holding.shares - allPurchaseShares);
      const holdingStartDate = holding.createdAt.toISOString().slice(0, 10);
      const sharesHeld = sharesBought + (date >= holdingStartDate ? initialShares : 0);
      const latestPrice = lastPrices.get(holding.ticker);
      if (latestPrice === undefined) continue;

      if (type === "market-value") {
        if (sharesHeld > 0) value += latestPrice * sharesHeld;
        continue;
      }

      const initialTrackedShares = Math.max(0, trackedCostShares(holding) - allPurchaseShares);
      const initialCostBasis = Math.max(0, trackedCostBasis(holding)
        - tickerPurchases.reduce((total, purchase) => total + purchase.shares * purchase.pricePerShare, 0));
      const trackedSharesHeld = sharesBought + (date >= holdingStartDate ? initialTrackedShares : 0);
      const costBasisHeld = costBought + (date >= holdingStartDate ? initialCostBasis : 0);
      if (trackedSharesHeld > 0) {
        value += latestPrice * trackedSharesHeld - costBasisHeld;
        hasTrackedValue = true;
      }
    }
    if (type === "gain-loss" ? hasTrackedValue : value > 0) result.push({ timestamp, value });
  }
  return result;
}

export function portfolioHistory(
  holdings: PortfolioHolding[],
  purchases: PortfolioPurchase[],
  history: Record<string, MarketCandle[]>,
): { timestamp: number; value: number }[] {
  return portfolioHistoryByType(holdings, purchases, history, "market-value");
}

export function portfolioGainHistory(
  holdings: PortfolioHolding[],
  purchases: PortfolioPurchase[],
  history: Record<string, MarketCandle[]>,
): { timestamp: number; value: number }[] {
  return portfolioHistoryByType(holdings, purchases, history, "gain-loss");
}

export function holdingHistory(
  holding: PortfolioHolding,
  purchases: PortfolioPurchase[],
  candles: MarketCandle[],
): { timestamp: number; value: number }[] {
  return portfolioHistoryByType(
    [holding],
    purchases.filter((purchase) => purchase.ticker === holding.ticker),
    { [holding.ticker]: candles },
    "market-value",
  );
}

export function holdingGainHistory(
  holding: PortfolioHolding,
  purchases: PortfolioPurchase[],
  candles: MarketCandle[],
): { timestamp: number; value: number }[] {
  return portfolioHistoryByType(
    [holding],
    purchases.filter((purchase) => purchase.ticker === holding.ticker),
    { [holding.ticker]: candles },
    "gain-loss",
  );
}
