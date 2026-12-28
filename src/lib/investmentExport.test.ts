import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { createInvestmentWorkbook } from "./investmentExport";

describe("investment Excel export", () => {
  it("creates detailed sheets for accounts, assets, purchases, valuations, and income", () => {
    const workbook = createInvestmentWorkbook({
      householdName: "Casa Test",
      accounts: [{
        id: "account-1",
        name: "Cetesdirecto",
        type: "government_bonds",
        provider: "Cetes",
        notes: "Main account",
        createdAt: new Date("2026-01-01T12:00:00Z"),
      }],
      holdings: [{
        id: "holding-1",
        accountId: "account-1",
        name: "Udibono 2031",
        kind: "udibono",
        ticker: "UDI31",
        currency: "MXN",
        incomeFrequency: "semiannual",
        nextPaymentDate: "2026-10-23",
        amountInvestedMinor: 100000,
        currentValueMinor: 125000,
        currentValueDate: "2026-06-01",
        notes: "Retirement",
        createdAt: new Date("2026-01-01T12:00:00Z"),
        updatedAt: new Date("2026-06-01T12:00:00Z"),
      }],
      expenses: [{
        id: "expense-1",
        amountMinor: 50000,
        currency: "MXN",
        merchant: "Monthly purchase",
        categoryId: "investments",
        investmentAccountId: "account-1",
        investmentHoldingId: "holding-1",
        expenseDate: "2026-06-02",
        paymentMethod: "bank_transfer",
        source: "manual",
        receiptPath: null,
        notes: "Transfer 500",
        createdBy: "user-1",
        createdByName: "Ana",
        createdAt: new Date("2026-06-02T12:00:00Z"),
        updatedAt: new Date("2026-06-02T12:00:00Z"),
      }],
      valuations: [{
        id: "valuation-1",
        accountId: "account-1",
        valueMinor: 175000,
        valuationDate: "2026-06-01",
        createdAt: new Date("2026-06-01T12:00:00Z"),
      }],
      income: [{
        id: "income-1",
        accountId: "account-1",
        holdingId: "holding-1",
        type: "coupon",
        amountMinor: 12000,
        currency: "MXN",
        expectedDate: "2026-04-23",
        receivedDate: "2026-04-24",
        reinvested: true,
        notes: "Coupon",
        createdAt: new Date("2026-04-24T12:00:00Z"),
      }],
      categories: [{ id: "investments", name: "Investments", icon: "chart", color: "green" }],
    });

    expect(workbook.SheetNames).toEqual([
      "Summary",
      "Accounts",
      "Assets",
      "Purchases",
      "Valuations",
      "Income",
    ]);

    const purchases = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets.Purchases, { header: 1 });
    expect(purchases[0]).toContain("Purchase date");
    expect(purchases[1]).toContain("Monthly purchase");
    expect(purchases[1]).toContain("Udibono 2031");
  });
});
