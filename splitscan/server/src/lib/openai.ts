/**
 * openai.ts — gpt-4o-mini receipt scanning. SERVER-SIDE ONLY.
 *
 * The phone uploads a photo to our backend; this module forwards it to
 * OpenAI and returns a validated draft. The API key never reaches the device.
 *
 * The model output is ALWAYS treated as untrusted: zod-validated, coerced,
 * and on any failure we return an empty low-confidence draft so the user can
 * enter items manually (manual entry is first-class, §6.5).
 */
import OpenAI from "openai";
import { z } from "zod";
import { env } from "../env";

const openai = new OpenAI({ apiKey: env.openaiApiKey });

// §6.3 — exact prompts from the spec.
const SYSTEM_PROMPT =
  "You are a receipt and handwritten-order parser for the Philippines. You extract line items " +
  "and charges from an image, which may be a printed receipt OR a handwritten order slip " +
  "(e.g. from a karinderia). Prices are in Philippine pesos and are TAX-INCLUSIVE — the price " +
  "shown is the final price. Do NOT add VAT. Only treat explicit service charges, delivery " +
  "fees, or discounts as adjustments. Return ONLY valid JSON matching the schema. If you are " +
  "unsure of a value, make your best guess and lower the confidence. Never invent items that " +
  "are not visible.";

const USER_PROMPT = `Extract this bill. Return JSON only, no prose, matching exactly:
{
  "currency": "PHP",
  "store_name": "string|null",
  "date": "YYYY-MM-DD|null",
  "items": [ { "name": "string", "quantity": 1, "unit_price": 0.0, "amount": 0.0 } ],
  "adjustments": [ { "kind": "service_charge|delivery_fee|discount|other", "label": "string", "amount": 0.0 } ],
  "printed_total": 0.0,
  "confidence": "high|medium|low"
}`;

// §6.4 — schema for the model's JSON, with heavy coercion so a slightly
// off-spec response degrades gracefully instead of crashing.
const scanResultSchema = z.object({
  store_name: z.string().nullish(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish()
    .catch(null),
  items: z
    .array(
      z.object({
        name: z.coerce.string().catch("Item"),
        quantity: z.coerce.number().positive().catch(1),
        amount: z.coerce.number().catch(0),
      }),
    )
    .catch([]),
  adjustments: z
    .array(
      z.object({
        kind: z.enum(["service_charge", "delivery_fee", "discount", "other"]).catch("other"),
        label: z.coerce.string().catch(""),
        amount: z.coerce.number().catch(0),
      }),
    )
    .catch([]),
  printed_total: z.coerce.number().nullish().catch(null),
  confidence: z.enum(["high", "medium", "low"]).catch("low"),
});

/** A draft receipt in centavos, ready for the app's Item Editor. NOT persisted. */
export interface ScanDraft {
  storeName: string | null;
  receiptDate: string | null;
  items: { name: string; quantity: number; amountCents: number }[];
  adjustments: {
    kind: "service_charge" | "delivery_fee" | "discount" | "other";
    label: string;
    amountCents: number;
  }[];
  printedTotalCents: number | null;
  confidence: "high" | "medium" | "low";
}

/** Pesos (float from the model) → integer centavos. The ONLY float→int point. */
function toCentavos(pesos: number): number {
  return Math.round(pesos * 100);
}

const EMPTY_DRAFT: ScanDraft = {
  storeName: null,
  receiptDate: null,
  items: [],
  adjustments: [],
  printedTotalCents: null,
  confidence: "low",
};

/**
 * Scan a receipt image with gpt-4o-mini vision. Never throws for model
 * problems — a failed/unreadable scan returns the empty low-confidence draft
 * and the user proceeds manually.
 */
export async function scanReceiptImage(imageBuffer: Buffer, mimeType: string): Promise<ScanDraft> {
  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: USER_PROMPT },
            {
              type: "image_url",
              image_url: { url: `data:${mimeType};base64,${imageBuffer.toString("base64")}` },
            },
          ],
        },
      ],
    });

    const raw = response.choices[0]?.message?.content;
    if (!raw) return EMPTY_DRAFT;

    const parsed = scanResultSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      console.warn("Scan response failed validation:", parsed.error.message);
      return EMPTY_DRAFT;
    }
    const result = parsed.data;

    return {
      storeName: result.store_name ?? null,
      receiptDate: result.date ?? null,
      items: result.items.map((item) => ({
        name: item.name.trim() || "Item",
        quantity: item.quantity,
        amountCents: toCentavos(item.amount),
      })),
      adjustments: result.adjustments
        // Ignore any VAT-breakdown lines the model might emit (§6.4) — line
        // item prices are already tax-inclusive.
        .filter((a) => !/\bvat\b/i.test(a.label))
        .map((a) => {
          const cents = toCentavos(a.amount);
          return {
            kind: a.kind,
            label: a.label.trim() || a.kind.replace("_", " "),
            // Discounts are stored NEGATIVE regardless of how the model signed it.
            amountCents: a.kind === "discount" ? -Math.abs(cents) : cents,
          };
        }),
      printedTotalCents: result.printed_total == null ? null : toCentavos(result.printed_total),
      confidence: result.confidence,
    };
  } catch (err) {
    // Network problems, OpenAI errors, malformed JSON — all degrade to manual entry.
    console.warn("Receipt scan failed:", err instanceof Error ? err.message : err);
    return EMPTY_DRAFT;
  }
}
