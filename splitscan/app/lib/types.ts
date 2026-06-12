/**
 * Shapes of the JSON the SplitScan server returns (see server/src/lib/serialize.ts).
 * Money always arrives as BOTH integer centavos and a preformatted display
 * string — the app never does float math on money.
 */

export interface Money {
  amountCents: number;
  amountDisplay: string; // "₱1,234.56"
}

export interface Person {
  id: string;
  name: string;
  archived: boolean;
  createdAt: string;
}

export interface ItemShare {
  personId: string;
  sharePercent: number; // e.g. 33.333
}

export interface LineItem extends Money {
  id: string;
  name: string;
  quantity: number;
  sortOrder: number;
  shares: ItemShare[];
}

export type AdjustmentKind = "service_charge" | "delivery_fee" | "discount" | "other";

export interface Adjustment extends Money {
  id: string;
  kind: AdjustmentKind;
  label: string;
}

export interface PerPersonTotal {
  personId: string;
  itemSubtotal: Money;
  adjustmentShare: Money;
  total: Money;
}

export interface Receipt {
  id: string;
  eventId: string;
  payerPersonId: string;
  storeName: string | null;
  receiptDate: string | null; // YYYY-MM-DD
  imageUrl: string | null;
  scanConfidence: "high" | "medium" | "low" | null;
  printedTotalCents: number | null;
  printedTotalDisplay: string | null;
  items: LineItem[];
  adjustments: Adjustment[];
  computed: {
    itemsTotal: Money;
    adjustmentsTotal: Money;
    grandTotal: Money;
    printedTotalMismatch: boolean;
    valid: boolean;
    invalidItemIndexes: number[];
    perPerson: PerPersonTotal[];
  };
}

export interface BalanceEntry {
  personId: string;
  name: string;
  net: Money; // positive = is owed money, negative = owes
}

export interface Transfer extends Money {
  fromPersonId: string;
  fromName: string;
  toPersonId: string;
  toName: string;
}

export interface Balances {
  perPerson: BalanceEntry[];
  transfers: Transfer[];
}

export interface EventSummary {
  id: string;
  title: string;
  eventDate: string | null;
  settled: boolean;
  participantCount: number;
  receiptCount: number;
  total: Money;
}

export interface EventParticipant {
  personId: string;
  name: string;
  archived: boolean;
}

export interface EventDetail extends EventSummary {
  participants: EventParticipant[];
  receipts: Receipt[];
  balances: Balances;
}

/** What POST /receipts/scan returns: a draft to pre-fill the Item Editor. */
export interface ScanResponse {
  eventId: string;
  imageUrl: string;
  draft: {
    storeName: string | null;
    receiptDate: string | null;
    items: { name: string; quantity: number; amountCents: number }[];
    adjustments: { kind: AdjustmentKind; label: string; amountCents: number }[];
    printedTotalCents: number | null;
    confidence: "high" | "medium" | "low";
  };
}

/** Body for POST /receipts and PATCH /receipts/:id. */
export interface ReceiptBody {
  eventId?: string; // required on POST, omitted on PATCH
  payerPersonId: string;
  storeName?: string | null;
  receiptDate?: string | null;
  imageUrl?: string | null;
  printedTotalCents?: number | null;
  scanConfidence?: "high" | "medium" | "low" | null;
  items: {
    name: string;
    quantity: number;
    amountCents: number;
    shares: ItemShare[];
  }[];
  adjustments: { kind: AdjustmentKind; label: string; amountCents: number }[];
}
