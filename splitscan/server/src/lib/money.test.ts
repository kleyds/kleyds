import { describe, expect, it } from "vitest";
import {
  computeReceipt,
  defaultEqualShares,
  formatCentavos,
  netBalances,
  printedTotalMismatch,
  sharesSumTo100,
  simplifyDebts,
  splitItem,
  splitProportional,
  type Debt,
} from "./money";

const sum = (record: Record<string, number>) =>
  Object.values(record).reduce((a, b) => a + b, 0);

describe("splitItem — equal split rounding to exact total", () => {
  it("splits 100.00 three ways and still sums exactly to 10000", () => {
    const p = defaultEqualShares(3); // 33.333
    const split = splitItem(10000, [
      { personId: "a", sharePercent: p },
      { personId: "b", sharePercent: p },
      { personId: "c", sharePercent: p },
    ]);
    expect(sum(split)).toBe(10000);
    // 3333/3333/3334 in some deterministic order
    expect(Object.values(split).sort()).toEqual([3333, 3333, 3334]);
  });

  it("splits 0.01 seven ways without losing or inventing centavos", () => {
    const p = defaultEqualShares(7); // 14.286
    const shares = ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({
      personId: id,
      sharePercent: p,
    }));
    const split = splitItem(1, shares);
    expect(sum(split)).toBe(1);
    expect(Object.values(split).filter((v) => v === 1)).toHaveLength(1);
  });

  it("is deterministic (ties broken by person id)", () => {
    const p = defaultEqualShares(2);
    const a = splitItem(101, [
      { personId: "zed", sharePercent: p },
      { personId: "amy", sharePercent: p },
    ]);
    const b = splitItem(101, [
      { personId: "amy", sharePercent: p },
      { personId: "zed", sharePercent: p },
    ]);
    expect(a).toEqual(b);
    expect(a.amy).toBe(51); // tie on remainder -> lower id gets the extra centavo
    expect(a.zed).toBe(50);
  });
});

describe("splitItem — subset split", () => {
  it("only the assigned subset pays", () => {
    const split = splitItem(45000, [
      { personId: "maria", sharePercent: 50 },
      { personId: "jr", sharePercent: 50 },
    ]);
    expect(split).toEqual({ maria: 22500, jr: 22500 });
    expect(split.kiko).toBeUndefined();
  });

  it("uneven custom percentages distribute exactly", () => {
    const split = splitItem(9999, [
      { personId: "a", sharePercent: 70 },
      { personId: "b", sharePercent: 30 },
    ]);
    expect(sum(split)).toBe(9999);
    // 6999.3 / 2999.7 -> b has the larger fractional part, so b gets the residual centavo
    expect(split.a).toBe(6999);
    expect(split.b).toBe(3000);
  });
});

describe("share validation — percents that don't sum to 100", () => {
  it("accepts equal-split rounding like 3 × 33.333", () => {
    const p = defaultEqualShares(3);
    expect(
      sharesSumTo100([
        { personId: "a", sharePercent: p },
        { personId: "b", sharePercent: p },
        { personId: "c", sharePercent: p },
      ]),
    ).toBe(true);
  });

  it("rejects a real mistake like 50 + 40", () => {
    expect(
      sharesSumTo100([
        { personId: "a", sharePercent: 50 },
        { personId: "b", sharePercent: 40 },
      ]),
    ).toBe(false);
  });

  it("flags the receipt invalid and reports which item is broken", () => {
    const result = computeReceipt({
      payerPersonId: "a",
      items: [
        {
          amountCents: 1000,
          shares: [
            { personId: "a", sharePercent: 50 },
            { personId: "b", sharePercent: 50 },
          ],
        },
        {
          amountCents: 2000,
          shares: [
            { personId: "a", sharePercent: 60 },
            { personId: "b", sharePercent: 60 },
          ],
        },
      ],
      adjustments: [],
    });
    expect(result.valid).toBe(false);
    expect(result.invalidItemIndexes).toEqual([1]);
  });

  it("flags items with no shares at all", () => {
    const result = computeReceipt({
      payerPersonId: "a",
      items: [{ amountCents: 1000, shares: [] }],
      adjustments: [],
    });
    expect(result.valid).toBe(false);
    expect(result.invalidItemIndexes).toEqual([0]);
  });
});

describe("splitProportional — adjustment distribution", () => {
  it("distributes a service charge proportionally to item subtotals", () => {
    // a spent 300, b spent 100 -> 10% service charge of 40 -> 30/10
    const split = splitProportional(4000, { a: 30000, b: 10000 });
    expect(split).toEqual({ a: 3000, b: 1000 });
  });

  it("reconciles exactly when proportions don't divide evenly", () => {
    const split = splitProportional(1001, { a: 1, b: 1, c: 1 });
    expect(sum(split)).toBe(1001);
    expect(Object.values(split).sort()).toEqual([333, 334, 334]);
  });

  it("handles negative amounts (discounts) symmetrically", () => {
    const split = splitProportional(-1001, { a: 1, b: 1, c: 1 });
    expect(sum(split)).toBe(-1001);
    expect(Object.values(split).sort((x, y) => x - y)).toEqual([-334, -334, -333]);
  });

  it("falls back to equal split when all subtotals are zero", () => {
    const split = splitProportional(900, { a: 0, b: 0, c: 0 });
    expect(sum(split)).toBe(900);
    expect(split).toEqual({ a: 300, b: 300, c: 300 });
  });
});

describe("computeReceipt — full receipt math", () => {
  it("combines items, service charge and discount into exact totals", () => {
    // Maria pays. Items: shared ulam 250 (50/50), Maria's drink 80,
    // JR's rice 25. Service charge 35.50, discount -50.
    const result = computeReceipt({
      payerPersonId: "maria",
      items: [
        {
          amountCents: 25000,
          shares: [
            { personId: "maria", sharePercent: 50 },
            { personId: "jr", sharePercent: 50 },
          ],
        },
        { amountCents: 8000, shares: [{ personId: "maria", sharePercent: 100 }] },
        { amountCents: 2500, shares: [{ personId: "jr", sharePercent: 100 }] },
      ],
      adjustments: [{ amountCents: 3550 }, { amountCents: -5000 }],
    });

    expect(result.valid).toBe(true);
    expect(result.itemsTotalCents).toBe(35500);
    expect(result.adjustmentsTotalCents).toBe(-1450);
    expect(result.grandTotalCents).toBe(34050);

    // Item subtotals: maria 12500 + 8000 = 20500; jr 12500 + 2500 = 15000.
    expect(result.itemSubtotalsCents).toEqual({ maria: 20500, jr: 15000 });

    // Net adjustment -1450 split 20500:15000 -> maria -837.18..., jr -612.67...
    expect(sum(result.adjustmentSharesCents)).toBe(-1450);

    // Receipt totals reconcile to the grand total exactly.
    expect(sum(result.receiptTotalsCents)).toBe(34050);

    // Only JR owes Maria (she paid).
    expect(result.debts).toEqual([
      {
        debtorPersonId: "jr",
        creditorPersonId: "maria",
        amountCents: result.receiptTotalsCents.jr,
      },
    ]);
  });
});

describe("printed total sanity check", () => {
  it("passes within the 2-centavo tolerance", () => {
    expect(printedTotalMismatch(10000, 10002)).toBe(false);
    expect(printedTotalMismatch(10000, 9998)).toBe(false);
  });
  it("fails beyond tolerance", () => {
    expect(printedTotalMismatch(10000, 10003)).toBe(true);
  });
  it("never flags when there is no printed total", () => {
    expect(printedTotalMismatch(10000, null)).toBe(false);
  });
});

describe("multi-receipt event netting", () => {
  it("nets debts across receipts and always sums to zero", () => {
    // Receipt 1: maria paid, jr owes her 150. Receipt 2: jr paid, maria owes 90.
    const debts: Debt[] = [
      { debtorPersonId: "jr", creditorPersonId: "maria", amountCents: 15000 },
      { debtorPersonId: "maria", creditorPersonId: "jr", amountCents: 9000 },
    ];
    const net = netBalances(debts);
    expect(net.maria).toBe(6000);
    expect(net.jr).toBe(-6000);
    expect(sum(net)).toBe(0);
  });

  it("aggregates the same person across many receipts", () => {
    const debts: Debt[] = [
      { debtorPersonId: "jr", creditorPersonId: "maria", amountCents: 100 },
      { debtorPersonId: "kiko", creditorPersonId: "maria", amountCents: 200 },
      { debtorPersonId: "maria", creditorPersonId: "kiko", amountCents: 50 },
    ];
    const net = netBalances(debts);
    expect(net).toEqual({ maria: 250, jr: -100, kiko: -150 });
    expect(sum(net)).toBe(0);
  });
});

describe("simplifyDebts — settle-up", () => {
  it("produces transfers that reconcile every net balance to zero", () => {
    const net = { a: 70000, b: -30000, c: -25000, d: -15000 };
    const transfers = simplifyDebts(net);

    // Replay the transfers against the balances.
    const replay: Record<string, number> = { ...net };
    for (const t of transfers) {
      expect(t.amountCents).toBeGreaterThan(0);
      replay[t.fromPersonId] += t.amountCents;
      replay[t.toPersonId] -= t.amountCents;
    }
    for (const v of Object.values(replay)) expect(v).toBe(0);

    // 1 creditor, 3 debtors -> exactly 3 transfers (the minimum).
    expect(transfers).toHaveLength(3);
  });

  it("settles a perfect creditor/debtor pair with one transfer", () => {
    const transfers = simplifyDebts({ a: 5000, b: -5000 });
    expect(transfers).toEqual([{ fromPersonId: "b", toPersonId: "a", amountCents: 5000 }]);
  });

  it("never emits more transfers than people minus one", () => {
    const net = { a: 100, b: 250, c: -90, d: -200, e: -60 };
    const transfers = simplifyDebts(net);
    expect(transfers.length).toBeLessThanOrEqual(4);
  });

  it("returns nothing when everyone is settled", () => {
    expect(simplifyDebts({ a: 0, b: 0 })).toEqual([]);
    expect(simplifyDebts({})).toEqual([]);
  });
});

describe("formatCentavos", () => {
  it("formats pesos with commas and two decimals", () => {
    expect(formatCentavos(123456789)).toBe("₱1,234,567.89");
    expect(formatCentavos(5)).toBe("₱0.05");
    expect(formatCentavos(0)).toBe("₱0.00");
    expect(formatCentavos(-12345)).toBe("-₱123.45");
  });
});
