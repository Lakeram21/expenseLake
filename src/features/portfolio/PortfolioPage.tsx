import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { ChartNoAxesCombined, Plus, RefreshCw, ShieldCheck, ShoppingCart, Trash2, TrendingUp, X } from "lucide-react";
import type { User } from "firebase/auth";
import {
  buyPortfolioShares, deletePortfolioHolding, fetchPortfolioCandles, fetchPortfolioQuotes,
  HISTORY_RANGES, listPortfolioHoldings, listPortfolioPurchases,
  type HistoryRange,
} from "../../services/portfolioService";
import {
  holdingGainHistory, holdingGainLoss, holdingHistory, portfolioGainHistory,
  portfolioHistory, trackedCostBasis, trackedCostShares,
} from "../../lib/portfolio";
import { localDateString } from "../../lib/dates";
import type { MarketCandle, MarketQuote, PortfolioHolding, PortfolioPurchase } from "../../types";

const MAX_HOLDINGS = 25;
type PortfolioChartType = "market-value" | "gain-loss";

function formatCurrency(value: number, compact = false): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercent(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatQuoteTime(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
    .format(new Date(timestamp * 1000));
}

export default function PortfolioPage({ user }: { user: User }) {
  const apiConfigured = Boolean(import.meta.env.VITE_MARKET_API_URL?.trim());
  const [holdings, setHoldings] = useState<PortfolioHolding[]>([]);
  const [quotes, setQuotes] = useState<Record<string, MarketQuote>>({});
  const [history, setHistory] = useState<Record<string, MarketCandle[]>>({});
  const [purchases, setPurchases] = useState<PortfolioPurchase[]>([]);
  const [chartType, setChartType] = useState<PortfolioChartType>("market-value");
  const [range, setRange] = useState<HistoryRange>("1M");
  const [selectedTicker, setSelectedTicker] = useState("PORTFOLIO");
  const [showForm, setShowForm] = useState(false);
  const [ticker, setTicker] = useState("");
  const [tickerLocked, setTickerLocked] = useState(false);
  const [shares, setShares] = useState("");
  const [pricePerShare, setPricePerShare] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(localDateString());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState("");
  const [quoteError, setQuoteError] = useState("");
  const [historyError, setHistoryError] = useState("");

  const loadHistory = useCallback(async (nextHoldings: PortfolioHolding[], nextRange: HistoryRange) => {
    if (!apiConfigured || nextHoldings.length === 0) {
      setHistory({});
      setHistoryError("");
      return;
    }
    setHistoryLoading(true);
    setHistoryError("");
    const results = await Promise.allSettled(
      nextHoldings.map(async (holding) => [
        holding.ticker,
        await fetchPortfolioCandles(user, holding.ticker, nextRange),
      ] as const),
    );
    const nextHistory: Record<string, MarketCandle[]> = {};
    const failed = results.flatMap((result, index) => {
      if (result.status !== "rejected") return [];
      const ticker = nextHoldings[index].ticker;
      const message = result.reason instanceof Error
        ? result.reason.message
        : "Price history could not be loaded.";
      return [`${ticker}: ${message}`];
    });
    for (const result of results) {
      if (result.status === "fulfilled") nextHistory[result.value[0]] = result.value[1];
    }
    setHistory(nextHistory);
    setHistoryError(failed.length > 0
      ? failed.slice(0, 3).join(" ")
        + (failed.length > 3 ? ` ${failed.length - 3} more ticker history request(s) failed.` : "")
      : Object.values(nextHistory).every((candles) => candles.length === 0)
        ? "No historical data was returned for these holdings."
        : "");
    setHistoryLoading(false);
  }, [apiConfigured, user]);

  const reload = useCallback(async (showSpinner = true) => {
    if (showSpinner) setRefreshing(true);
    setError("");
    setQuoteError("");
    setQuotes({});
    try {
      const nextHoldings = await listPortfolioHoldings(user.uid);
      const nextPurchases = await listPortfolioPurchases(user.uid, nextHoldings.map((holding) => holding.ticker));
      setHoldings(nextHoldings);
      setPurchases(nextPurchases);
      if (selectedTicker !== "PORTFOLIO"
        && !nextHoldings.some((holding) => holding.ticker === selectedTicker)) {
        setSelectedTicker("PORTFOLIO");
      }
      if (!apiConfigured) {
        setQuoteError("Add VITE_MARKET_API_URL after deploying the secure market-data Worker to enable quotes.");
        setHistory({});
      } else if (nextHoldings.length > 0) {
        const [quoteResult] = await Promise.allSettled([
          fetchPortfolioQuotes(user, nextHoldings.map((holding) => holding.ticker)),
          loadHistory(nextHoldings, range),
        ]);
        if (quoteResult.status === "fulfilled") {
          setQuotes(Object.fromEntries(quoteResult.value.map((quote) => [quote.ticker, quote])));
        } else {
          setQuoteError(quoteResult.reason instanceof Error
            ? quoteResult.reason.message
            : "Couldn't load market quotes.");
        }
      } else {
        setQuotes({});
        setHistory({});
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't load your private portfolio.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [apiConfigured, loadHistory, range, selectedTicker, user]);

  useEffect(() => { void reload(false); }, [reload]);

  const chartData = useMemo(() => {
    if (chartType === "gain-loss") {
      if (selectedTicker === "PORTFOLIO") return portfolioGainHistory(holdings, purchases, history);
      const holding = holdings.find((item) => item.ticker === selectedTicker);
      return holding ? holdingGainHistory(holding, purchases, history[selectedTicker] ?? []) : [];
    }
    const portfolio = portfolioHistory(holdings, purchases, history);
    if (selectedTicker === "PORTFOLIO") return portfolio;
    const holding = holdings.find((item) => item.ticker === selectedTicker);
    return holding ? holdingHistory(holding, purchases, history[selectedTicker] ?? []) : [];
  }, [chartType, history, holdings, purchases, selectedTicker]);
  const hasSelectedCandles = selectedTicker === "PORTFOLIO"
    ? holdings.some((holding) => (history[holding.ticker]?.length ?? 0) > 0)
    : (history[selectedTicker]?.length ?? 0) > 0;

  const summary = useMemo(() => {
    let marketValue = 0;
    let dailyChange = 0;
    let previousValue = 0;
    let costBasis = 0;
    let basisMarketValue = 0;
    let basisCount = 0;
    const totalPaid = purchases.reduce(
      (total, purchase) => total + purchase.shares * purchase.pricePerShare,
      0,
    );
    for (const holding of holdings) {
      const quote = quotes[holding.ticker];
      if (quote) {
        marketValue += quote.currentPrice * holding.shares;
        dailyChange += quote.change * holding.shares;
        previousValue += quote.previousClose * holding.shares;
      }
      const gain = quote ? holdingGainLoss(holding, quote) : null;
      if (gain !== null && quote) {
        costBasis += trackedCostBasis(holding);
        basisMarketValue += quote.currentPrice * trackedCostShares(holding);
        basisCount += 1;
      }
    }
    return {
      marketValue,
      dailyChange,
      dailyPercent: previousValue > 0 ? dailyChange / previousValue * 100 : 0,
      totalPaid,
      costBasis,
      gain: basisMarketValue - costBasis,
      basisCount,
    };
  }, [holdings, purchases, quotes]);

  function openAddForm(initialTicker = "") {
    setTicker(initialTicker);
    setTickerLocked(false);
    setShares("");
    setPricePerShare("");
    setPurchaseDate(localDateString());
    setError("");
    setShowForm(true);
  }

  function openBuyMore(holding: PortfolioHolding) {
    setTicker(holding.ticker);
    setTickerLocked(true);
    setShares("");
    setPricePerShare("");
    setPurchaseDate(localDateString());
    setError("");
    setShowForm(true);
  }

  async function submitHolding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await buyPortfolioShares(user.uid, {
        ticker,
        shares: Number(shares),
        pricePerShare: Number(pricePerShare),
        purchaseDate,
      });
      setShowForm(false);
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't save this holding.");
    } finally {
      setSaving(false);
    }
  }

  async function removeHolding(holding: PortfolioHolding) {
    if (!window.confirm(`Remove ${holding.ticker} and its purchase history from your private portfolio?`)) return;
    setError("");
    try {
      await deletePortfolioHolding(user.uid, holding.ticker);
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't remove this holding.");
    }
  }

  function selectRange(nextRange: HistoryRange) {
    setRange(nextRange);
    void loadHistory(holdings, nextRange);
  }

  const selectedQuote = selectedTicker === "PORTFOLIO" ? null : quotes[selectedTicker];
  const currentSelectedHolding = holdings.find((holding) => holding.ticker === selectedTicker);
  const currentChartValue = selectedTicker === "PORTFOLIO"
    ? chartType === "gain-loss" ? summary.gain : summary.marketValue
    : chartType === "gain-loss"
      ? currentSelectedHolding && selectedQuote
        ? holdingGainLoss(currentSelectedHolding, selectedQuote) ?? 0
        : 0
      : selectedQuote
        ? selectedQuote.currentPrice * (currentSelectedHolding?.shares ?? 0)
        : 0;
  const selectedHasTrackedCost = selectedTicker === "PORTFOLIO"
    ? summary.basisCount > 0
    : Boolean(currentSelectedHolding && trackedCostShares(currentSelectedHolding) > 0);
  const chartColor = chartType === "gain-loss"
    ? currentChartValue >= 0 ? "#4d8c5a" : "#b85f57"
    : "#648ccf";

  return (
    <section className="feature-page portfolio-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">PRIVATE TO YOUR ACCOUNT</span>
          <h1>Portfolio performance</h1>
          <p>Track ticker-based holdings and market prices in one place.</p>
        </div>
        <div className="heading-actions">
          <button className="button button-secondary" onClick={() => void reload()} disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? "portfolio-spin" : ""} /> Refresh
          </button>
          <button className="button button-primary" onClick={() => openAddForm()}>
            <Plus size={16} /> Record purchase
          </button>
        </div>
      </div>

      <div className="portfolio-private-note"><ShieldCheck size={16} /><span>This portfolio is private to your sign-in. It is not shared with household members.</span></div>
      {error && <div className="page-alert" role="alert">{error}</div>}
      {quoteError && <div className="portfolio-alert" role="status">{quoteError}</div>}

      <div className="portfolio-summary-grid">
        <article className="content-card portfolio-summary-card">
          <span>Portfolio value <small>USD</small></span>
          <strong>{holdings.length > 0 && Object.keys(quotes).length > 0 ? formatCurrency(summary.marketValue) : "—"}</strong>
          <small>Quoted positions only · {Object.keys(quotes).length} of {holdings.length} tickers</small>
        </article>
        <article className="content-card portfolio-summary-card">
          <span>Total paid <small>RECORDED PURCHASES</small></span>
          <strong>{summary.totalPaid > 0 ? formatCurrency(summary.totalPaid) : "—"}</strong>
          <small>{holdings.length > 0 && Object.keys(quotes).length > 0
            ? `Market value ${formatCurrency(summary.marketValue)}`
            : "Market value waiting for quotes"}</small>
        </article>
        <article className="content-card portfolio-summary-card">
          <span>Today’s change</span>
          <strong className={summary.dailyChange < 0 ? "negative" : "positive"}>
            {Object.keys(quotes).length > 0 ? `${summary.dailyChange >= 0 ? "+" : "−"}${formatCurrency(Math.abs(summary.dailyChange))}` : "—"}
          </strong>
          <small>{Object.keys(quotes).length > 0 ? formatPercent(summary.dailyPercent) : "Waiting for market data"}</small>
        </article>
        <article className="content-card portfolio-summary-card">
          <span>Gain / loss on tracked shares</span>
          <strong className={summary.gain < 0 ? "negative" : "positive"}>
            {summary.basisCount > 0 ? `${summary.gain >= 0 ? "+" : "−"}${formatCurrency(Math.abs(summary.gain))}` : "—"}
          </strong>
          <small>{summary.basisCount} of {holdings.length} holdings with tracked purchase cost</small>
        </article>
      </div>

      {showForm && <form className="content-card portfolio-form" onSubmit={(event) => void submitHolding(event)}>
        <div className="investment-form-heading">
          <div>
            <strong>{tickerLocked ? `Buy more ${ticker}` : "Record a stock purchase"}</strong>
            <span>Each buy is saved with its date and per-share price for your private performance history.</span>
          </div>
          <button type="button" className="icon-button" aria-label="Close holding form" onClick={() => setShowForm(false)}><X size={17} /></button>
        </div>
        <div className="investment-form-fields">
          <label className="field"><span>Ticker</span><input value={ticker} onChange={(event) => setTicker(event.target.value.toUpperCase())} placeholder="e.g. VTI or VXUS" maxLength={15} disabled={tickerLocked} required /></label>
          <label className="field"><span>Shares</span><input inputMode="decimal" type="number" min="0.000001" max="1000000" step="0.000001" value={shares} onChange={(event) => setShares(event.target.value)} placeholder="e.g. 4.5" required /></label>
          <label className="field"><span>Purchase price per share <em>USD</em></span><input inputMode="decimal" type="number" min="0.000001" max="1000000" step="0.000001" value={pricePerShare} onChange={(event) => setPricePerShare(event.target.value)} placeholder="e.g. 250.00" required /></label>
          <label className="field"><span>Purchase date</span><input type="date" value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} required /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="portfolio-form-actions">
          <button type="button" className="button button-secondary" onClick={() => setShowForm(false)}>Cancel</button>
          <button className="button button-primary" disabled={saving}>{saving ? "Saving…" : "Save purchase"}</button>
        </div>
      </form>}

      <section className="content-card portfolio-chart-card" aria-label="Portfolio market performance chart">
        <div className="portfolio-chart-heading">
          <div>
            <span className="eyebrow">{chartType === "market-value" ? "MARKET VALUE HISTORY" : "PERFORMANCE HISTORY"}</span>
            <h2>{selectedTicker === "PORTFOLIO" ? "Portfolio" : selectedTicker}</h2>
          </div>
          <label className="portfolio-chart-select"><span className="sr-only">Chart selection</span>
            <select value={selectedTicker} onChange={(event) => setSelectedTicker(event.target.value)}>
              <option value="PORTFOLIO">Portfolio</option>
              {holdings.map((holding) => <option key={holding.ticker} value={holding.ticker}>{holding.ticker}</option>)}
            </select>
          </label>
        </div>
        {(selectedTicker === "PORTFOLIO" ? Object.keys(quotes).length > 0 : Boolean(selectedQuote))
          && (chartType === "market-value" || selectedHasTrackedCost)
          && <strong className={`portfolio-chart-value ${chartType === "gain-loss" ? currentChartValue < 0 ? "negative" : "positive" : ""}`}>
            {chartType === "gain-loss"
              ? `${currentChartValue >= 0 ? "+" : "−"}${formatCurrency(Math.abs(currentChartValue))}`
              : formatCurrency(currentChartValue)}
          </strong>}
        <div className="portfolio-chart-modes" aria-label="Chart metric">
          <button className={chartType === "market-value" ? "active" : ""} onClick={() => setChartType("market-value")}>Market value</button>
          <button className={chartType === "gain-loss" ? "active" : ""} onClick={() => setChartType("gain-loss")}>Gain / loss</button>
        </div>
        <div className="portfolio-range-picker" aria-label="Chart time range">
          {HISTORY_RANGES.map((item) => <button key={item} className={range === item ? "active" : ""} onClick={() => selectRange(item)}>{item}</button>)}
        </div>
        <div className="portfolio-chart">
          {historyLoading && <div className="portfolio-chart-empty">Loading price history…</div>}
          {!historyLoading && chartData.length > 0 && <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 12, left: 3, bottom: 0 }}>
              <defs><linearGradient id="portfolio-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={chartColor} stopOpacity={0.28} /><stop offset="95%" stopColor={chartColor} stopOpacity={0.02} /></linearGradient></defs>
              <CartesianGrid stroke="#edf0ec" vertical={false} />
              <XAxis dataKey="timestamp" tickFormatter={(value: number) => new Date(value * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })} tick={{ fill: "#929d94", fontSize: 9 }} axisLine={false} tickLine={false} minTickGap={32} />
              <YAxis domain={["auto", "auto"]} tickFormatter={(value: number) => formatCurrency(value, true)} tick={{ fill: "#929d94", fontSize: 9 }} axisLine={false} tickLine={false} width={66} />
              <Tooltip labelFormatter={(value) => new Date(Number(value) * 1000).toLocaleString()} formatter={(value) => [formatCurrency(Number(value)), chartType === "gain-loss" ? "Unrealized gain / loss" : selectedTicker === "PORTFOLIO" ? "Portfolio value" : selectedTicker]} />
              <Area type="monotone" dataKey="value" stroke={chartColor} strokeWidth={2} fill="url(#portfolio-fill)" isAnimationActive={false} connectNulls />
            </AreaChart>
          </ResponsiveContainer>}
          {!historyLoading && chartData.length === 0 && <div className="portfolio-chart-empty">
            {holdings.length === 0
              ? "Add a ticker to see its market history."
              : !apiConfigured
                ? "Deploy the market-data Worker to load chart history."
                : hasSelectedCandles
                  ? "The available prices are before your recorded purchase date. The chart will start when Finnhub publishes a candle for a day you held this investment."
                  : "Finnhub returned no candles for this ticker and range. Try a wider range; if no range works, check that your Finnhub plan includes historical stock candles."}
          </div>}
        </div>
        <p className="portfolio-chart-disclaimer">{chartType === "market-value"
          ? "Chart estimates market value using shares purchased on or before each date and available historical prices."
          : "Chart estimates unrealized gain/loss from known purchase costs and historical prices; it excludes untracked cost basis and does not include dividends or fees."} Older positions entered before purchase tracking began use the date first added to this tracker as their starting date. Market data may be delayed or unavailable.</p>
        {historyError && <p className="portfolio-chart-warning" role="status">{historyError}</p>}
      </section>

      <section className="content-card portfolio-holdings-card">
        <div className="portfolio-holdings-heading">
          <div><h2>Holdings</h2><p>{holdings.length} of {MAX_HOLDINGS} private ticker positions</p></div>
          {Object.keys(quotes).length > 0 && <span>
            Prices as of {formatQuoteTime(Math.max(...Object.values(quotes).map((quote) => quote.quoteTimestamp)))}
            {" · checked "}{formatQuoteTime(Math.max(...Object.values(quotes).map((quote) => quote.fetchedAt)))}
          </span>}
        </div>
        {loading && <div className="portfolio-empty-state">Loading your private portfolio…</div>}
        {!loading && holdings.length === 0 && <div className="portfolio-empty-state">
          <span className="portfolio-empty-icon"><ChartNoAxesCombined size={21} /></span>
          <strong>Your performance portfolio is ready</strong>
          <span>Add the tickers and share amounts you want to track. This data is stored privately under your sign-in.</span>
          <button className="button button-primary" onClick={() => openAddForm()}><Plus size={15} /> Record your first purchase</button>
        </div>}
        {!loading && holdings.length > 0 && <div className="portfolio-table-wrap">
          <table className="portfolio-table">
            <thead><tr><th>Ticker</th><th>Shares</th><th>Price</th><th>Total paid</th><th>Today</th><th>Gain / loss</th><th>Market value</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{holdings.map((holding) => {
              const quote = quotes[holding.ticker];
              const holdingValue = quote ? quote.currentPrice * holding.shares : null;
              const gain = quote ? holdingGainLoss(holding, quote) : null;
              const costShares = trackedCostShares(holding);
              const costBasis = trackedCostBasis(holding);
              const gainPercent = gain !== null && costBasis > 0
                ? gain / costBasis * 100
                : null;
              const dayChange = quote ? quote.change * holding.shares : null;
              return <tr key={holding.ticker} className={selectedTicker === holding.ticker ? "selected" : ""} onClick={() => setSelectedTicker(holding.ticker)}>
                <td><strong className="portfolio-ticker">{holding.ticker}</strong><span className="portfolio-ticker-currency">USD assumed</span></td>
                <td>{holding.shares.toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                <td>{quote ? formatCurrency(quote.currentPrice) : "—"}</td>
                <td>{costShares > 0 ? formatCurrency(costBasis) : "No cost tracked"}</td>
                <td className={dayChange === null ? "" : dayChange < 0 ? "negative" : "positive"}>
                  {quote && dayChange !== null ? <>{dayChange >= 0 ? "+" : "−"}{formatCurrency(Math.abs(dayChange))}<small>{formatPercent(quote.changePercent)}</small></> : "—"}
                </td>
                <td className={gain === null ? "" : gain < 0 ? "negative" : "positive"}>
                  {gain !== null && gainPercent !== null ? <>{gain >= 0 ? "+" : "−"}{formatCurrency(Math.abs(gain))}<small>{formatPercent(gainPercent)}</small></> : costShares === 0 ? "No cost tracked" : "—"}
                </td>
                <td>{holdingValue === null ? "—" : formatCurrency(holdingValue)}</td>
                <td><div className="portfolio-row-actions">
                  <button className="icon-button" aria-label={`Buy more ${holding.ticker}`} title="Buy more" onClick={(event) => { event.stopPropagation(); openBuyMore(holding); }}><ShoppingCart size={14} /></button>
                  <button className="icon-button danger-icon" aria-label={`Remove ${holding.ticker}`} onClick={(event) => { event.stopPropagation(); void removeHolding(holding); }}><Trash2 size={14} /></button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </section>
      {purchases.length > 0 && <section className="content-card portfolio-purchases-card">
        <div className="portfolio-holdings-heading">
          <div><h2>Purchase history</h2><p>{selectedTicker === "PORTFOLIO" ? "All recorded buys" : `${selectedTicker} recorded buys`}</p></div>
        </div>
        <div className="portfolio-table-wrap">
          <table className="portfolio-table portfolio-purchases-table">
            <thead><tr><th>Date</th><th>Ticker</th><th>Shares bought</th><th>Price / share</th><th>Total purchase</th></tr></thead>
            <tbody>{purchases
              .filter((purchase) => selectedTicker === "PORTFOLIO" || purchase.ticker === selectedTicker)
              .slice(0, 50)
              .map((purchase) => <tr key={purchase.id}>
                <td>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(`${purchase.purchaseDate}T12:00:00`))}</td>
                <td><strong className="portfolio-ticker">{purchase.ticker}</strong></td>
                <td>{purchase.shares.toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                <td>{formatCurrency(purchase.pricePerShare)}</td>
                <td>{formatCurrency(purchase.shares * purchase.pricePerShare)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        {purchases.filter((purchase) => selectedTicker === "PORTFOLIO" || purchase.ticker === selectedTicker).length > 50
          && <p className="portfolio-chart-disclaimer">Showing the 50 most recent purchases for this view.</p>}
      </section>}
      <p className="portfolio-disclaimer"><TrendingUp size={13} /> Initial version assumes USD-denominated tickers; foreign listings are not currency-converted. Prices are for tracking only, may be delayed, and do not provide trade execution or investment advice.</p>
    </section>
  );
}
