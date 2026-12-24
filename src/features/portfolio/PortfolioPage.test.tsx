import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "firebase/auth";
import type { MarketQuote, PortfolioHolding } from "../../types";

const services = vi.hoisted(() => ({
  buyPortfolioShares: vi.fn(),
  deletePortfolioHolding: vi.fn(),
  fetchPortfolioCandles: vi.fn(),
  fetchPortfolioQuotes: vi.fn(),
  listPortfolioHoldings: vi.fn(),
  listPortfolioPurchases: vi.fn(),
}));

vi.mock("../../services/portfolioService", () => ({
  ...services,
  HISTORY_RANGES: ["1D", "1W", "1M", "6M", "YTD", "1Y", "5Y", "MAX"],
}));
vi.mock("recharts", () => ({
  AreaChart: () => null,
  Area: () => null,
  CartesianGrid: () => null,
  ResponsiveContainer: () => <div />,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

import PortfolioPage from "./PortfolioPage";

const user = { uid: "private-user", getIdToken: vi.fn() } as unknown as User;
const holding: PortfolioHolding = {
  ticker: "VTI",
  shares: 4,
  averageCostPerShare: 250,
  trackedShares: 4,
  totalCostBasis: 1000,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};
const quote: MarketQuote = {
  ticker: "VTI",
  currentPrice: 300,
  change: 2,
  changePercent: 0.67,
  previousClose: 298,
  quoteTimestamp: 1_800_000_000,
  fetchedAt: 1_800_000_000,
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  services.listPortfolioPurchases.mockResolvedValue([]);
});

beforeEach(() => {
  services.listPortfolioPurchases.mockResolvedValue([]);
});

describe("private portfolio performance page", () => {
  it("shows portfolio data as private and displays quote-based value and cost-basis gain", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    services.listPortfolioHoldings.mockResolvedValue([holding]);
    services.listPortfolioPurchases.mockResolvedValue([{
      id: "purchase-1",
      ticker: "VTI",
      shares: 4,
      pricePerShare: 250,
      purchaseDate: "2026-01-01",
      createdAt: new Date("2026-01-01"),
    }]);
    services.fetchPortfolioQuotes.mockResolvedValue([quote]);
    services.fetchPortfolioCandles.mockResolvedValue([
      { timestamp: 1_799_000_000, close: 290 },
      { timestamp: 1_800_000_000, close: 300 },
    ]);

    render(<PortfolioPage user={user} />);

    expect(screen.getByText(/private to your sign-in/i)).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("$1,200.00").length).toBeGreaterThan(0));
    expect(screen.getAllByText("$1,000.00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+$200.00").length).toBeGreaterThan(0);
    expect(services.fetchPortfolioQuotes).toHaveBeenCalledWith(user, ["VTI"]);
  });

  it("lets the signed-in user add a ticker holding", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    const actor = userEvent.setup();
    services.listPortfolioHoldings.mockResolvedValue([]);
    services.buyPortfolioShares.mockResolvedValue(undefined);
    services.fetchPortfolioQuotes.mockResolvedValue([]);
    services.fetchPortfolioCandles.mockResolvedValue([]);

    render(<PortfolioPage user={user} />);
    await actor.click(await screen.findByRole("button", { name: /record your first purchase/i }));
    await actor.type(screen.getByLabelText("Ticker"), "vxus");
    await actor.type(screen.getByLabelText("Shares"), "3.5");
    await actor.type(screen.getByLabelText(/purchase price per share/i), "60");
    const dateInput = screen.getByLabelText("Purchase date");
    await actor.clear(dateInput);
    await actor.type(dateInput, "2026-10-12");
    await actor.click(screen.getByRole("button", { name: "Save purchase" }));

    await waitFor(() => expect(services.buyPortfolioShares).toHaveBeenCalledWith("private-user", {
      ticker: "VXUS",
      shares: 3.5,
      pricePerShare: 60,
      purchaseDate: "2026-10-12",
    }));
  });

  it("records additional purchases for an existing ticker with its own date and price", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    const actor = userEvent.setup();
    services.listPortfolioHoldings.mockResolvedValue([holding]);
    services.buyPortfolioShares.mockResolvedValue(undefined);
    services.fetchPortfolioQuotes.mockResolvedValue([quote]);
    services.fetchPortfolioCandles.mockResolvedValue([]);

    render(<PortfolioPage user={user} />);
    await actor.click(await screen.findByRole("button", { name: "Buy more VTI" }));
    await actor.type(screen.getByLabelText("Shares"), "2");
    await actor.type(screen.getByLabelText(/purchase price per share/i), "310");
    const dateInput = screen.getByLabelText("Purchase date");
    await actor.clear(dateInput);
    await actor.type(dateInput, "2026-11-10");
    await actor.click(screen.getByRole("button", { name: "Save purchase" }));

    await waitFor(() => expect(services.buyPortfolioShares).toHaveBeenCalledWith("private-user", {
      ticker: "VTI",
      shares: 2,
      pricePerShare: 310,
      purchaseDate: "2026-11-10",
    }));
  });

  it("surfaces quote-service errors rather than presenting them as valid prices", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    services.listPortfolioHoldings.mockResolvedValue([holding]);
    services.fetchPortfolioQuotes.mockRejectedValue(new Error("Market data service is not configured."));
    services.fetchPortfolioCandles.mockResolvedValue([]);

    render(<PortfolioPage user={user} />);

    expect(await screen.findByText("Market data service is not configured.")).toBeTruthy();
    expect(screen.queryByText("$1,200.00")).toBeNull();
  });

  it("explains when available candles predate the holding", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    services.listPortfolioHoldings.mockResolvedValue([{
      ...holding,
      createdAt: new Date("2026-11-15T00:00:00.000Z"),
    }]);
    services.fetchPortfolioQuotes.mockResolvedValue([quote]);
    services.fetchPortfolioCandles.mockResolvedValue([
      { timestamp: Date.parse("2026-11-14T00:00:00.000Z") / 1000, close: 300 },
    ]);

    render(<PortfolioPage user={user} />);

    expect(await screen.findByText(/available prices are before your recorded purchase date/i)).toBeTruthy();
  });

  it("explains when Finnhub returns no candles for the selected range", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    services.listPortfolioHoldings.mockResolvedValue([holding]);
    services.fetchPortfolioQuotes.mockResolvedValue([quote]);
    services.fetchPortfolioCandles.mockResolvedValue([]);

    render(<PortfolioPage user={user} />);

    expect(await screen.findByText(/Finnhub returned no candles for this ticker and range/i)).toBeTruthy();
  });

  it("shows Finnhub access errors instead of hiding them behind a generic chart warning", async () => {
    vi.stubEnv("VITE_MARKET_API_URL", "https://market.example.workers.dev");
    services.listPortfolioHoldings.mockResolvedValue([holding]);
    services.fetchPortfolioQuotes.mockResolvedValue([quote]);
    services.fetchPortfolioCandles.mockRejectedValue(new Error(
      "Finnhub denied access to historical candles. Check that your API plan includes stock candle data.",
    ));

    render(<PortfolioPage user={user} />);

    expect(await screen.findByText(/Finnhub denied access to historical candles/i)).toBeTruthy();
  });
});
