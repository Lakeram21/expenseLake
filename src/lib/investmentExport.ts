import * as XLSX from "xlsx";
import type {
  Category,
  Expense,
  InvestmentAccount,
  InvestmentHolding,
  InvestmentIncome,
  InvestmentValuation,
} from "../types";
import { incomeTotalsByCurrency, investmentTotals } from "./investments";

export interface InvestmentExportData {
  householdName: string;
  expenses: Expense[];
  accounts: InvestmentAccount[];
  holdings: InvestmentHolding[];
  income: InvestmentIncome[];
  valuations: InvestmentValuation[];
  categories: Category[];
}

function minorToMajor(value: number | undefined): number | null {
  return value === undefined ? null : value / 100;
}

export function createInvestmentWorkbook(data: InvestmentExportData): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  const accountNames = new Map(data.accounts.map((account) => [account.id, account.name]));
  const holdingNames = new Map(data.holdings.map((holding) => [holding.id, holding.name]));
  const categoryNames = new Map(data.categories.map((category) => [category.id, category.name]));
  const totals = investmentTotals(
    data.expenses,
    data.accounts,
    data.valuations,
    undefined,
    data.income,
    data.holdings,
  );
  const incomeTotals = incomeTotalsByCurrency(data.income);

  const summaryRows: (string | number | null)[][] = [
    ["Investment report", data.householdName],
    ["Report date", new Date().toISOString().slice(0, 10)],
    [],
    ["Summary", "Amount", "Currency"],
    ["Contributions to date", totals.contributedMinor / 100, "MXN"],
    ["Tracked portfolio value", totals.currentValueMinor / 100, "MXN"],
  ];
  for (const [currency, amount] of totals.currentValueByCurrency) {
    if (currency !== "MXN") summaryRows.push(["Tracked portfolio value", amount / 100, currency]);
  }
  for (const [currency, amount] of incomeTotals) {
    summaryRows.push(["Investment income", amount / 100, currency]);
  }
  summaryRows.push([]);
  summaryRows.push(["Record type", "Number of records"]);
  summaryRows.push(["Accounts", data.accounts.length]);
  summaryRows.push(["Assets", data.holdings.length]);
  summaryRows.push(["Purchases / contributions", data.expenses.filter((expense) => expense.investmentAccountId).length]);
  summaryRows.push(["Valuations", data.valuations.length]);
  summaryRows.push(["Income payments", data.income.length]);
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summaryRows), "Summary");

  const accountRows: (string | number | null)[][] = [
    ["Account name", "Type", "Provider", "Tracked MXN value", "Contributions", "Latest valuation", "Latest valuation date", "Notes"],
  ];
  for (const account of data.accounts) {
    const valuations = data.valuations
      .filter((valuation) => valuation.accountId === account.id)
      .sort((a, b) => b.valuationDate.localeCompare(a.valuationDate));
    accountRows.push([
      account.name,
      account.type,
      account.provider,
      (totals.currentValueByAccount.get(account.id) ?? 0) / 100,
      (totals.contributionsByAccount.get(account.id) ?? 0) / 100,
      minorToMajor(valuations[0]?.valueMinor),
      valuations[0]?.valuationDate ?? null,
      account.notes,
    ]);
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(accountRows), "Accounts");

  const assetRows: (string | number | null)[][] = [
    ["Asset name", "Ticker / identifier", "Type", "Account", "Currency", "Amount invested", "Current value", "Value date", "Linked contributions", "Total value", "Income frequency", "Next payment date", "Notes"],
  ];
  for (const holding of data.holdings) {
    const linkedContributions = totals.contributionsByHolding.get(holding.id) ?? 0;
    const recordedValue = holding.currentValueMinor ?? holding.amountInvestedMinor;
    const totalValue = recordedValue === undefined
      ? holding.currency === "MXN" ? linkedContributions : null
      : recordedValue + (holding.currency === "MXN" ? linkedContributions : 0);
    assetRows.push([
      holding.name,
      holding.ticker,
      holding.kind,
      accountNames.get(holding.accountId) ?? "",
      holding.currency,
      minorToMajor(holding.amountInvestedMinor),
      minorToMajor(holding.currentValueMinor),
      holding.currentValueDate ?? null,
      linkedContributions / 100,
      minorToMajor(totalValue ?? undefined),
      holding.incomeFrequency,
      holding.nextPaymentDate,
      holding.notes,
    ]);
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(assetRows), "Assets");

  const purchaseRows: (string | number | null)[][] = [
    ["Purchase date", "Account", "Asset", "Description", "Amount", "Currency", "Payment method", "Category", "Notes"],
  ];
  const purchases = data.expenses
    .filter((expense) => expense.investmentAccountId)
    .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate) || b.createdAt.getTime() - a.createdAt.getTime());
  for (const expense of purchases) {
    purchaseRows.push([
      expense.expenseDate,
      accountNames.get(expense.investmentAccountId ?? "") ?? "",
      expense.investmentHoldingId ? holdingNames.get(expense.investmentHoldingId) ?? "" : "",
      expense.merchant ?? "",
      expense.amountMinor / 100,
      expense.currency,
      expense.paymentMethod ?? "",
      categoryNames.get(expense.categoryId) ?? expense.categoryId,
      expense.notes,
    ]);
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(purchaseRows), "Purchases");

  const valuationRows: (string | number | null)[][] = [
    ["Valuation date", "Account", "Valuation amount", "Currency"],
  ];
  for (const valuation of [...data.valuations].sort((a, b) => b.valuationDate.localeCompare(a.valuationDate))) {
    valuationRows.push([
      valuation.valuationDate,
      accountNames.get(valuation.accountId) ?? "",
      valuation.valueMinor / 100,
      "MXN",
    ]);
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(valuationRows), "Valuations");

  const incomeRows: (string | number | null)[][] = [
    ["Received date", "Expected date", "Account", "Asset", "Payment type", "Amount", "Currency", "Reinvested", "Notes"],
  ];
  for (const payment of [...data.income].sort((a, b) => b.receivedDate.localeCompare(a.receivedDate))) {
    incomeRows.push([
      payment.receivedDate,
      payment.expectedDate,
      accountNames.get(payment.accountId) ?? "",
      holdingNames.get(payment.holdingId) ?? "",
      payment.type,
      payment.amountMinor / 100,
      payment.currency,
      payment.reinvested ? "Yes" : "No",
      payment.notes,
    ]);
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(incomeRows), "Income");

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    sheet["!cols"] = [];
    const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
    for (let column = range.s.c; column <= range.e.c; column += 1) {
      let width = 12;
      for (let row = range.s.r; row <= range.e.r; row += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
        const length = cell?.v === undefined ? 0 : String(cell.v).length;
        width = Math.min(60, Math.max(width, length + 2));
      }
      sheet["!cols"].push({ wch: width });
    }
  }

  return workbook;
}

export function downloadInvestmentWorkbook(data: InvestmentExportData): void {
  const workbook = createInvestmentWorkbook(data);
  const safeName = data.householdName
    .trim()
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase() || "household";
  XLSX.writeFile(workbook, `investments-${safeName}-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
