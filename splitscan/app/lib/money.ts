/**
 * Client-side money helpers.
 *
 * The SERVER owns the real math (server/src/lib/money.ts) and every API
 * response carries computed totals. The app only needs:
 *   - formatting centavos for display,
 *   - parsing the user's peso text input into integer centavos,
 *   - a LIVE PREVIEW of the per-item split while editing (mirrors the
 *     server's largest-remainder rule so the preview matches what will be
 *     saved to the centavo).
 */

/** Integer centavos -> "₱1,234.56". */
export function formatCentavos(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const pesos = Math.floor(abs / 100);
  const centavos = abs % 100;
  const withCommas = pesos.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}₱${withCommas}.${centavos.toString().padStart(2, "0")}`;
}

/**
 * Parse user-typed pesos ("123", "123.4", "1,250.50") into integer centavos.
 * Returns null when the text isn't a usable amount yet.
 */
export function parsePesosToCents(text: string): number | null {
  const cleaned = text.replace(/[₱,\s]/g, "");
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === "" || cleaned === "-") return null;
  const [whole, frac = ""] = cleaned.replace("-", "").split(".");
  const cents = Number(whole || "0") * 100 + Number(frac.padEnd(2, "0") || "0");
  return cleaned.startsWith("-") ? -cents : cents;
}

/** Integer centavos -> editable text ("123.45"), without the peso sign. */
export function centsToText(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${(abs % 100).toString().padStart(2, "0")}`;
}

/** Equal-split default percent for k people: 3 -> 33.333. */
export function defaultEqualShares(k: number): number {
  return Math.round((100 / k) * 1000) / 1000;
}

/**
 * Same tolerance as the server: equal splits like 3 × 33.333 (= 99.999) are
 * valid; real mistakes (50 + 40) are not.
 */
export function sharesSumTo100(percents: number[]): boolean {
  const milli = percents.reduce((acc, p) => acc + Math.round(p * 1000), 0);
  return Math.abs(milli - 100_000) <= 50;
}

/**
 * Preview of the per-item split — a faithful mirror of the server's
 * largest-remainder distribution (floor, then hand leftover centavos to the
 * largest fractional parts, ties by ascending person id).
 */
export function previewSplit(
  amountCents: number,
  shares: { personId: string; sharePercent: number }[],
): Record<string, number> {
  const result: Record<string, number> = {};
  if (shares.length === 0 || !Number.isInteger(amountCents)) return result;

  const weights = shares.map((s) => ({
    id: s.personId,
    weight: Math.round(s.sharePercent * 1000),
  }));
  const weightSum = weights.reduce((acc, w) => acc + w.weight, 0);
  if (weightSum === 0) return result;

  const sign = amountCents < 0 ? -1 : 1;
  const abs = Math.abs(amountCents);

  const computed = weights.map((w) => {
    const product = abs * w.weight;
    return { id: w.id, floor: Math.floor(product / weightSum), remainder: product % weightSum };
  });

  let leftover = abs - computed.reduce((acc, c) => acc + c.floor, 0);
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
