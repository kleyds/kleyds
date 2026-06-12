/**
 * serialize.ts — converts Prisma rows into API responses.
 *
 * Two jobs:
 *  1. Type conversion. Prisma returns BIGINT as `bigint` and NUMERIC as
 *     `Decimal`; JSON can't carry either. Centavo amounts fit comfortably in
 *     a JS number (2^53 centavos ≈ ₱90 trillion), so we convert with Number().
 *  2. Money math. Every receipt/event response carries the COMPUTED per-person
 *     totals, net balances and settle-up transfers from lib/money.ts, so the
 *     mobile app never re-implements the math.
 */
import type { Adjustment, Event, EventParticipant, ItemShare, LineItem, Person, Receipt } from "@prisma/client";
import {
  computeReceipt,
  formatCentavos,
  netBalances,
  printedTotalMismatch,
  simplifyDebts,
  type Debt,
  type Share,
} from "./money";

// ---------- Prisma row shapes (with the relations our routes include) ----------

export type ReceiptRow = Receipt & {
  lineItems: (LineItem & { shares: ItemShare[] })[];
  adjustments: Adjustment[];
};

export type EventRow = Event & {
  participants: (EventParticipant & { person: Person })[];
  receipts: ReceiptRow[];
};

// ---------- helpers ----------

/** Both representations of an amount, per the API contract. */
function money(cents: number) {
  return { amountCents: cents, amountDisplay: formatCentavos(cents) };
}

/** Prisma `@db.Date` comes back as a Date at UTC midnight → "YYYY-MM-DD". */
function isoDate(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function sharesOf(item: LineItem & { shares: ItemShare[] }): Share[] {
  return item.shares.map((s) => ({
    personId: s.personId,
    sharePercent: Number(s.sharePercent),
  }));
}

// ---------- receipt ----------

export function serializeReceipt(receipt: ReceiptRow) {
  const computed = computeReceipt({
    payerPersonId: receipt.payerPersonId,
    items: receipt.lineItems.map((item) => ({
      amountCents: Number(item.amountCents),
      shares: sharesOf(item),
    })),
    adjustments: receipt.adjustments.map((a) => ({ amountCents: Number(a.amountCents) })),
  });

  const printedTotalCents =
    receipt.printedTotalCents == null ? null : Number(receipt.printedTotalCents);

  return {
    id: receipt.id,
    eventId: receipt.eventId,
    payerPersonId: receipt.payerPersonId,
    storeName: receipt.storeName,
    receiptDate: isoDate(receipt.receiptDate),
    imageUrl: receipt.imageUrl,
    scanConfidence: receipt.scanConfidence,
    printedTotalCents,
    printedTotalDisplay: printedTotalCents == null ? null : formatCentavos(printedTotalCents),
    items: receipt.lineItems.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: Number(item.quantity),
      ...money(Number(item.amountCents)),
      sortOrder: item.sortOrder,
      shares: item.shares.map((s) => ({
        personId: s.personId,
        sharePercent: Number(s.sharePercent),
      })),
    })),
    adjustments: receipt.adjustments.map((a) => ({
      id: a.id,
      kind: a.kind,
      label: a.label,
      ...money(Number(a.amountCents)),
    })),
    computed: {
      itemsTotal: money(computed.itemsTotalCents),
      adjustmentsTotal: money(computed.adjustmentsTotalCents),
      grandTotal: money(computed.grandTotalCents),
      // §5.3 red banner condition — never silently auto-corrected.
      printedTotalMismatch: printedTotalMismatch(computed.grandTotalCents, printedTotalCents),
      valid: computed.valid,
      invalidItemIndexes: computed.invalidItemIndexes,
      perPerson: Object.entries(computed.receiptTotalsCents).map(([personId, totalCents]) => ({
        personId,
        itemSubtotal: money(computed.itemSubtotalsCents[personId] ?? 0),
        adjustmentShare: money(computed.adjustmentSharesCents[personId] ?? 0),
        total: money(totalCents),
      })),
    },
  };
}

/** The directed debts a receipt contributes to balance computations. */
export function receiptDebts(receipt: ReceiptRow): Debt[] {
  return computeReceipt({
    payerPersonId: receipt.payerPersonId,
    items: receipt.lineItems.map((item) => ({
      amountCents: Number(item.amountCents),
      shares: sharesOf(item),
    })),
    adjustments: receipt.adjustments.map((a) => ({ amountCents: Number(a.amountCents) })),
  }).debts;
}

// ---------- balances (event-level or global) ----------

/**
 * Net balances + simplified settle-up for any set of receipts.
 * `peopleNames` maps person id → display name so the app gets names inline.
 */
export function serializeBalances(receipts: ReceiptRow[], peopleNames: Map<string, string>) {
  const debts = receipts.flatMap(receiptDebts);
  const net = netBalances(debts);
  const transfers = simplifyDebts(net);

  return {
    perPerson: Object.entries(net)
      .map(([personId, netCents]) => ({
        personId,
        name: peopleNames.get(personId) ?? "Unknown",
        net: money(netCents),
      }))
      .sort((a, b) => b.net.amountCents - a.net.amountCents),
    transfers: transfers.map((t) => ({
      fromPersonId: t.fromPersonId,
      fromName: peopleNames.get(t.fromPersonId) ?? "Unknown",
      toPersonId: t.toPersonId,
      toName: peopleNames.get(t.toPersonId) ?? "Unknown",
      ...money(t.amountCents),
    })),
  };
}

// ---------- event ----------

export function serializeEventSummary(event: EventRow) {
  const totalCents = event.receipts.reduce((acc, r) => {
    const items = r.lineItems.reduce((s, i) => s + Number(i.amountCents), 0);
    const adj = r.adjustments.reduce((s, a) => s + Number(a.amountCents), 0);
    return acc + items + adj;
  }, 0);

  return {
    id: event.id,
    title: event.title,
    eventDate: isoDate(event.eventDate),
    settled: event.settled,
    participantCount: event.participants.length,
    receiptCount: event.receipts.length,
    total: money(totalCents),
  };
}

export function serializeEvent(event: EventRow) {
  const peopleNames = new Map(event.participants.map((p) => [p.personId, p.person.name]));

  return {
    ...serializeEventSummary(event),
    participants: event.participants.map((p) => ({
      personId: p.personId,
      name: p.person.name,
      archived: p.person.archived,
    })),
    receipts: event.receipts.map(serializeReceipt),
    balances: serializeBalances(event.receipts, peopleNames),
  };
}
