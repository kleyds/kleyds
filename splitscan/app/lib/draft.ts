/**
 * A tiny in-memory hand-off for scan results.
 *
 * Expo Router params must be strings, and a scanned draft is a rich object —
 * so the Scan screen stashes the draft here and the Item Editor consumes it
 * on mount. Nothing here needs to survive an app restart (an unconsumed
 * draft is just an unsaved scan).
 */
import type { ScanResponse } from "./types";

let pendingDraft: ScanResponse | null = null;

export function stashDraft(draft: ScanResponse) {
  pendingDraft = draft;
}

/** Returns the stashed draft (once) and clears it. */
export function consumeDraft(): ScanResponse | null {
  const draft = pendingDraft;
  pendingDraft = null;
  return draft;
}
