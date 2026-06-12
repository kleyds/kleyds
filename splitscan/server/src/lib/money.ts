/**
 * money.ts — the ONE money module.
 *
 * Everything here works in INTEGER CENTAVOS (₱1.00 === 100). No floats are
 * ever stored or returned; the only "fractional" intermediate values are
 * exact integer remainders, so every distribution reconciles to its input
 * total to the centavo, deterministically.
 *
 * Percent shares arrive as decimals with up to 3 decimal places (e.g. 33.333,
 * matching the NUMERIC(6,3) column). Internally we convert them to integer
 * "milli-percent" (33.333% -> 33333) so all arithmetic stays in integers.
 */

/** One person's share of a single line item, as stored in `item_shares`. */
export interface Share {
  personId: string;
  /** Percent as a decimal, e.g. 33.333. Up to 3 decimal places. */
  sharePercent: number;
}

export interface LineItemInput {
  amountCents: number;
  shares: Share[];
}

export interface AdjustmentInput {
  /** Positive for charges, negative for discounts. */
  amountCents: number;
}

export interface ReceiptInput {
  payerPersonId: string;
  items: LineItemInput[];
  adjustments: AdjustmentInput[];
}

/** A directed debt: `debtor` owes `creditor` `amountCents`. */
export interface Debt {
  debtorPersonId: string;
  creditorPersonId: string;
  amountCents: number;
}

/** One settle-up instruction: "from pays to X". */
export interface Transfer {
  fromPersonId: string;
  toPersonId: string;
  amountCents: number;
}

export interface ReceiptComputation {
  /** Per-person item subtotal (sum of their per-item amounts). */
  itemSubtotalsCents: Record<string, number>;
  /** Per-person share of the (net) adjustments. */
  adjustmentSharesCents: Record<string, number>;
  /** Per-person receipt total = item subtotal + adjustment share. */
  receiptTotalsCents: Record<string, number>;
  /** Sum of line items only. */
  itemsTotalCents: number;
  /** Sum of adjustments only. */
  adjustmentsTotalCents: number;
  /** itemsTotal + adjustmentsTotal — what the receipt actually costs. */
  grandTotalCents: number;
  /** Directed debts toward the payer (one per non-payer participant). */
  debts: Debt[];
  /** True when every item's shares sum to 100% (within tolerance). */
  valid: boolean;
  /** Indices (into `items`) of items whose shares don't sum to 100%. */
  invalidItemIndexes: number[];
}

/**
 * Tolerance for "shares sum to 100%", in milli-percent.
 *
 * Equal splits are stored with 3 decimal places, so e.g. 3 people get 33.333%
 * each = 99.999% and 7 people get 14.286% each = 100.002%. Those must count
 * as valid — the residual-centavo rule absorbs the difference exactly.
 * 50 milli-percent (= 0.05%) comfortably covers every equal split of up to
 * 50 people while still catching real user mistakes (e.g. 50% + 40%).
 */
const SUM_TOLERANCE_MILLI = 50;

const MILLI_PER_100_PERCENT = 100_000;

/** Convert a decimal percent (33.333) to integer milli-percent (33333). */
function toMilliPercent(percent: number): number {
  return Math.round(percent * 1000);
}

/** Equal-split default percentages for k people, e.g. k=3 -> [33.333, ...]. */
export function defaultEqualShares(k: number): number {
  if (k <= 0) throw new Error("defaultEqualShares: k must be >= 1");
  return Math.round((100 / k) * 1000) / 1000;
}

/** Do these shares sum to 100% (within tolerance)? */
export function sharesSumTo100(shares: Share[]): boolean {
  const sum = shares.reduce((acc, s) => acc + toMilliPercent(s.sharePercent), 0);
  return Math.abs(sum - MILLI_PER_100_PERCENT) <= SUM_TOLERANCE_MILLI;
}

/**
 * Largest-remainder distribution: split `total` centavos across entries
 * proportionally to `weights`, flooring each share and then handing the
 * leftover centavos one at a time to the largest remainders. Ties are broken
 * by ascending `id` so the result is fully deterministic.
 *
 * Works for negative totals too (discounts): the split of -G is exactly the
 * negated split of G.
 *
 * `sum(result) === total`, always and exactly.
 */
function largestRemainder(
  total: number,
  entries: { id: string; weight: number }[],
): Record<string, number> {
  if (!Number.isInteger(total)) throw new Error("largestRemainder: total must be integer centavos");
  const result: Record<string, number> = {};
  if (entries.length === 0) return result;

  const weightSum = entries.reduce((acc, e) => acc + e.weight, 0);
  if (weightSum === 0) {
    // No basis to distribute on (e.g. an adjustment on a receipt whose items
    // are all zero). Fall back to an equal split by head count.
    return largestRemainder(
      total,
      entries.map((e) => ({ id: e.id, weight: 1 })),
    );
  }

  // Distribute |total| and restore the sign at the end so flooring always
  // rounds toward zero relative to the magnitude being split.
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);

  const computed = entries.map((e) => {
    // raw share = abs * weight / weightSum, kept exact as quotient+remainder.
    const product = abs * e.weight;
    const floor = Math.floor(product / weightSum);
    const remainder = product % weightSum;
    return { id: e.id, floor, remainder };
  });

  let leftover = abs - computed.reduce((acc, c) => acc + c.floor, 0);

  // Hand leftover centavos to the largest fractional parts; tie-break on id.
  const order = [...computed].sort(
    (a, b) => b.remainder - a.remainder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (const c of order) {
    if (leftover <= 0) break;
    c.floor += 1;
    leftover -= 1;
  }

  for (const c of computed) result[c.id] = sign * c.floor;
  return result;
}

/**
 * §5.1 Per-item split. Splits one line item's amount across its shares using
 * milli-percent weights. The per-person amounts always sum to `amountCents`
 * exactly, even when the percents only sum to ~100 (e.g. 3 × 33.333).
 */
export function splitItem(amountCents: number, shares: Share[]): Record<string, number> {
  if (!Number.isInteger(amountCents)) throw new Error("splitItem: amountCents must be integer");
  return largestRemainder(
    amountCents,
    shares.map((s) => ({ id: s.personId, weight: toMilliPercent(s.sharePercent) })),
  );
}

/**
 * §5.2 Adjustment distribution: proportional to each participant's item
 * subtotal on the receipt. Negative totals (discounts) work symmetrically.
 */
export function splitProportional(
  totalCents: number,
  basisCents: Record<string, number>,
): Record<string, number> {
  return largestRemainder(
    totalCents,
    Object.entries(basisCents).map(([id, weight]) => ({ id, weight })),
  );
}

/**
 * Compute everything about one receipt: per-person subtotals, adjustment
 * shares, receipt totals, validity, and the directed debts toward the payer
 * (§5.4). This is the single entry point the API uses.
 */
export function computeReceipt(receipt: ReceiptInput): ReceiptComputation {
  const itemSubtotals: Record<string, number> = {};
  const invalidItemIndexes: number[] = [];

  receipt.items.forEach((item, index) => {
    if (item.shares.length === 0 || !sharesSumTo100(item.shares)) {
      invalidItemIndexes.push(index);
    }
    if (item.shares.length === 0) return; // unassigned: nothing to distribute yet
    const split = splitItem(item.amountCents, item.shares);
    for (const [personId, cents] of Object.entries(split)) {
      itemSubtotals[personId] = (itemSubtotals[personId] ?? 0) + cents;
    }
  });

  const itemsTotal = receipt.items.reduce((acc, i) => acc + i.amountCents, 0);

  // §5.2 simplification: the distribution basis is identical for every
  // adjustment, so net them into one amount and distribute once. (They stay
  // separate rows in the DB for transparency.)
  const adjustmentsTotal = receipt.adjustments.reduce((acc, a) => acc + a.amountCents, 0);
  const adjustmentShares = splitProportional(adjustmentsTotal, itemSubtotals);

  const receiptTotals: Record<string, number> = {};
  for (const personId of Object.keys(itemSubtotals)) {
    receiptTotals[personId] = (itemSubtotals[personId] ?? 0) + (adjustmentShares[personId] ?? 0);
  }

  // §5.4: each non-payer owes the payer their receipt total. The payer's own
  // share is self-funded. (A negative receipt total — possible with a huge
  // discount — would mean the payer owes them; keep the direction consistent
  // by emitting it as a negative debt, which netting handles fine.)
  const debts: Debt[] = Object.entries(receiptTotals)
    .filter(([personId, cents]) => personId !== receipt.payerPersonId && cents !== 0)
    .map(([personId, cents]) => ({
      debtorPersonId: personId,
      creditorPersonId: receipt.payerPersonId,
      amountCents: cents,
    }));

  return {
    itemSubtotalsCents: itemSubtotals,
    adjustmentSharesCents: adjustmentShares,
    receiptTotalsCents: receiptTotals,
    itemsTotalCents: itemsTotal,
    adjustmentsTotalCents: adjustmentsTotal,
    grandTotalCents: itemsTotal + adjustmentsTotal,
    debts,
    valid: invalidItemIndexes.length === 0,
    invalidItemIndexes,
  };
}

/**
 * §5.3 Sanity check: does items + adjustments match the printed total?
 * `null` printedTotal means "model couldn't read one" — no mismatch then.
 */
export function printedTotalMismatch(
  grandTotalCents: number,
  printedTotalCents: number | null,
  toleranceCents = 2,
): boolean {
  if (printedTotalCents == null) return false;
  return Math.abs(grandTotalCents - printedTotalCents) > toleranceCents;
}

/**
 * §5.5 Net balance per person across a set of directed debts.
 * net > 0 → creditor (is owed money); net < 0 → debtor. Sums to zero.
 */
export function netBalances(debts: Debt[]): Record<string, number> {
  const net: Record<string, number> = {};
  for (const d of debts) {
    net[d.creditorPersonId] = (net[d.creditorPersonId] ?? 0) + d.amountCents;
    net[d.debtorPersonId] = (net[d.debtorPersonId] ?? 0) - d.amountCents;
  }
  return net;
}

/**
 * §5.6 Debt simplification — the greedy "largest creditor vs largest debtor"
 * algorithm. Returns the settle-up transfer list. Ties broken by person id
 * for determinism.
 */
export function simplifyDebts(net: Record<string, number>): Transfer[] {
  const creditors = Object.entries(net)
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ id, amount: v }));
  const debtors = Object.entries(net)
    .filter(([, v]) => v < 0)
    .map(([id, v]) => ({ id, amount: -v })); // store as positive "owes"

  const byAmountDesc = (a: { id: string; amount: number }, b: { id: string; amount: number }) =>
    b.amount - a.amount || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  const transfers: Transfer[] = [];
  creditors.sort(byAmountDesc);
  debtors.sort(byAmountDesc);

  while (creditors.length > 0 && debtors.length > 0) {
    const creditor = creditors[0];
    const debtor = debtors[0];
    const amount = Math.min(creditor.amount, debtor.amount);

    transfers.push({ fromPersonId: debtor.id, toPersonId: creditor.id, amountCents: amount });

    creditor.amount -= amount;
    debtor.amount -= amount;
    if (creditor.amount === 0) creditors.shift();
    if (debtor.amount === 0) debtors.shift();
    // Lists shrink monotonically and stay sorted enough for the greedy rule;
    // re-sort to keep "largest first" strictly true after partial settles.
    creditors.sort(byAmountDesc);
    debtors.sort(byAmountDesc);
  }

  return transfers;
}

/** Format integer centavos as "₱1,234.56". Display layer ONLY. */
export function formatCentavos(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const pesos = Math.floor(abs / 100);
  const centavos = abs % 100;
  const pesosWithCommas = pesos.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}₱${pesosWithCommas}.${centavos.toString().padStart(2, "0")}`;
}
