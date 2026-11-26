import { describe, expect, it } from "vitest";
import { categoriesOf, categoryLabel, expensesByCategory, hasCategory } from "./finance";
import type { FinanceData, Movement } from "./types";

describe("categorias adicionais", () => {
  const names: Record<string, string> = { mens: "Mensalidade", free: "Freelancer" };
  it("sem adicionais, só a principal", () => {
    expect(categoriesOf({ categoryId: "mens", extraCategoryIds: null })).toEqual(["mens"]);
  });
  it("principal + adicionais, sem repetir", () => {
    const m = { categoryId: "mens", extraCategoryIds: ["free", "mens"] };
    expect(categoriesOf(m)).toEqual(["mens", "free"]);
    expect(categoryLabel(m, (id) => names[id])).toBe("Mensalidade + Freelancer");
    expect(hasCategory(m, (id) => id === "free")).toBe(true);
  });
});

describe("relatórios com categorias adicionais", () => {
  const mov = (p: Partial<Movement>): Movement => ({
    id: Math.random().toString(), type: "inflow", date: "2026-11-05", competenceDate: "2026-11-05", dueDate: "2026-11-05", amount: 0,
    description: "", bankAccountId: "acc", categoryId: null, contactId: null, recurrenceId: null, paid: true,
    installment: 0, totalInstallments: 0, documentNumber: null, notes: null, ...p,
  });
  const data = {
    companyName: "", accounts: [{ id: "acc", name: "Caixa", bank: null, branch: null, accountNumber: null, initialBalance: 0, color: null, active: true, position: 0 }],
    groups: [], categories: [{ id: "mens", groupId: "g", name: "Mensalidade", icon: null, position: 0 }, { id: "free", groupId: "g", name: "Freelancer", icon: null, position: 1 }],
    contacts: [], recurrences: [], transfers: [], cards: [],
    movements: [mov({ amount: 4000, categoryId: "free", extraCategoryIds: ["mens"] }), mov({ amount: 1000, categoryId: "mens" })],
  } as FinanceData;

  it("o valor conta uma vez só, na primeira categoria", () => {
    const r = expensesByCategory(data, { accountIds: [] }, { start: "2026-11-01", end: "2026-11-30" }, 10, "inflow");
    expect(r.total).toBe(5000);
    expect(Object.fromEntries(r.rows.map((x) => [x.name, x.amount]))).toEqual({ Freelancer: 4000, Mensalidade: 1000 });
  });
});
