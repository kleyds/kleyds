/**
 * Item Editor — the core screen of SplitScan.
 *
 * One screen, three entry paths:
 *   - after a scan (pre-filled from the draft stashed by the Scan screen),
 *   - manual entry (empty receipt, no scan),
 *   - editing an existing receipt (?receiptId=...).
 *
 * Per line item: editable name + amount, participant chips (tap to
 * include/exclude), free-editable % per included person with a live peso
 * amount, and a red indicator when the percents don't total 100. Below the
 * items: adjustments, the payer picker, and a totals strip with the
 * printed-total mismatch banner. Save stays disabled while anything is
 * invalid — the math is only as good as the assignments.
 *
 * All amounts are integer centavos under the hood; text inputs are parsed
 * with parsePesosToCents and never stored as floats.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Button, Card, Chip, colors, ErrorBanner, Field, LoadingScreen } from "@/components/ui";
import { api } from "@/lib/api";
import { consumeDraft } from "@/lib/draft";
import {
  centsToText,
  defaultEqualShares,
  formatCentavos,
  parsePesosToCents,
  previewSplit,
  sharesSumTo100,
} from "@/lib/money";
import type { AdjustmentKind, EventDetail, Receipt, ReceiptBody } from "@/lib/types";

// ---------- local editing state (text fields stay text until save) ----------

interface EditShare {
  personId: string;
  percentText: string; // free-edited, e.g. "33.333"
}

interface EditItem {
  key: string; // local list key
  name: string;
  quantityText: string;
  amountText: string; // pesos, e.g. "123.45"
  shares: EditShare[];
}

interface EditAdjustment {
  key: string;
  kind: AdjustmentKind;
  label: string;
  amountText: string; // pesos; discounts coerced negative on save
}

let keyCounter = 0;
const nextKey = () => `k${++keyCounter}`;

const ADJUSTMENT_PRESETS: { kind: AdjustmentKind; label: string }[] = [
  { kind: "service_charge", label: "Service charge" },
  { kind: "delivery_fee", label: "Delivery fee" },
  { kind: "discount", label: "Discount" },
  { kind: "other", label: "Other" },
];

export default function ReceiptEditorScreen() {
  const { id: eventId, receiptId } = useLocalSearchParams<{ id: string; receiptId?: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isEditing = !!receiptId;

  const { data: event } = useQuery({
    queryKey: ["event", eventId],
    queryFn: () => api<EventDetail>(`/api/events/${eventId}`),
  });

  const [hydrated, setHydrated] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [receiptDate, setReceiptDate] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [scanConfidence, setScanConfidence] = useState<"high" | "medium" | "low" | null>(null);
  const [printedTotalText, setPrintedTotalText] = useState("");
  const [payerId, setPayerId] = useState<string | null>(null);
  const [items, setItems] = useState<EditItem[]>([]);
  const [adjustments, setAdjustments] = useState<EditAdjustment[]>([]);
  const [error, setError] = useState<string | null>(null);

  // ---------- hydrate once: from the existing receipt, or the scan draft ----------

  useEffect(() => {
    if (hydrated || !event) return;

    if (isEditing) {
      const receipt = event.receipts.find((r) => r.id === receiptId);
      if (!receipt) return; // event still loading the receipt; wait
      hydrateFromReceipt(receipt);
    } else {
      const scan = consumeDraft();
      if (scan) {
        setStoreName(scan.draft.storeName ?? "");
        setReceiptDate(scan.draft.receiptDate ?? "");
        setImageUrl(scan.imageUrl);
        setScanConfidence(scan.draft.confidence);
        setPrintedTotalText(
          scan.draft.printedTotalCents != null ? centsToText(scan.draft.printedTotalCents) : "",
        );
        setItems(
          scan.draft.items.map((item) => ({
            key: nextKey(),
            name: item.name,
            quantityText: String(item.quantity),
            amountText: centsToText(item.amountCents),
            shares: [], // user assigns people by tapping chips
          })),
        );
        setAdjustments(
          scan.draft.adjustments.map((a) => ({
            key: nextKey(),
            kind: a.kind,
            label: a.label,
            amountText: centsToText(a.amountCents),
          })),
        );
      }
    }
    setHydrated(true);
  }, [event, hydrated, isEditing, receiptId]);

  const hydrateFromReceipt = (receipt: Receipt) => {
    setStoreName(receipt.storeName ?? "");
    setReceiptDate(receipt.receiptDate ?? "");
    setImageUrl(receipt.imageUrl);
    setScanConfidence(receipt.scanConfidence);
    setPrintedTotalText(
      receipt.printedTotalCents != null ? centsToText(receipt.printedTotalCents) : "",
    );
    setPayerId(receipt.payerPersonId);
    setItems(
      receipt.items.map((item) => ({
        key: nextKey(),
        name: item.name,
        quantityText: String(item.quantity),
        amountText: centsToText(item.amountCents),
        shares: item.shares.map((s) => ({ personId: s.personId, percentText: String(s.sharePercent) })),
      })),
    );
    setAdjustments(
      receipt.adjustments.map((a) => ({
        key: nextKey(),
        kind: a.kind,
        label: a.label,
        amountText: centsToText(a.amountCents),
      })),
    );
  };

  // ---------- derived totals & validity ----------

  const participants = event?.participants ?? [];

  const itemsTotalCents = useMemo(
    () => items.reduce((acc, item) => acc + (parsePesosToCents(item.amountText) ?? 0), 0),
    [items],
  );
  const adjustmentsTotalCents = useMemo(
    () =>
      adjustments.reduce((acc, a) => {
        const cents = parsePesosToCents(a.amountText) ?? 0;
        return acc + (a.kind === "discount" ? -Math.abs(cents) : cents);
      }, 0),
    [adjustments],
  );
  const grandTotalCents = itemsTotalCents + adjustmentsTotalCents;
  const printedTotalCents = parsePesosToCents(printedTotalText);
  // §5.3 — small tolerance for rounding noise on the printed side.
  const printedMismatch =
    printedTotalCents != null && Math.abs(grandTotalCents - printedTotalCents) > 2;

  const itemValidity = (item: EditItem): "ok" | "unassigned" | "bad-sum" => {
    if (item.shares.length === 0) return "unassigned";
    const percents = item.shares.map((s) => Number(s.percentText));
    if (percents.some((p) => !Number.isFinite(p) || p < 0)) return "bad-sum";
    return sharesSumTo100(percents) ? "ok" : "bad-sum";
  };

  const allItemsValid =
    items.length > 0 &&
    items.every((item) => itemValidity(item) === "ok" && parsePesosToCents(item.amountText) != null);
  const canSave = allItemsValid && payerId != null;

  // ---------- item edits ----------

  const updateItem = (key: string, patch: Partial<EditItem>) =>
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  /**
   * Chip tap: include/exclude a person. Toggling re-defaults the included
   * subset to an equal split (custom % edits are only preserved while the
   * subset itself is unchanged).
   */
  const togglePerson = (item: EditItem, personId: string) => {
    const has = item.shares.some((s) => s.personId === personId);
    const personIds = has
      ? item.shares.filter((s) => s.personId !== personId).map((s) => s.personId)
      : [...item.shares.map((s) => s.personId), personId];
    const equal = personIds.length > 0 ? defaultEqualShares(personIds.length) : 0;
    updateItem(item.key, {
      shares: personIds.map((pid) => ({ personId: pid, percentText: String(equal) })),
    });
  };

  const setSharePercent = (item: EditItem, personId: string, percentText: string) =>
    updateItem(item.key, {
      shares: item.shares.map((s) => (s.personId === personId ? { ...s, percentText } : s)),
    });

  const addItem = () =>
    setItems((prev) => [
      ...prev,
      { key: nextKey(), name: "", quantityText: "1", amountText: "", shares: [] },
    ]);

  const deleteItem = (key: string) => setItems((prev) => prev.filter((i) => i.key !== key));

  const moveItem = (key: string, direction: -1 | 1) =>
    setItems((prev) => {
      const index = prev.findIndex((i) => i.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  // ---------- save / delete ----------

  const buildBody = (): ReceiptBody => ({
    ...(isEditing ? {} : { eventId }),
    payerPersonId: payerId!,
    storeName: storeName.trim() || null,
    receiptDate: /^\d{4}-\d{2}-\d{2}$/.test(receiptDate.trim()) ? receiptDate.trim() : null,
    imageUrl,
    printedTotalCents,
    scanConfidence,
    items: items.map((item) => ({
      name: item.name.trim() || "Item",
      quantity: Number(item.quantityText) > 0 ? Number(item.quantityText) : 1,
      amountCents: parsePesosToCents(item.amountText) ?? 0,
      shares: item.shares.map((s) => ({
        personId: s.personId,
        sharePercent: Number(s.percentText),
      })),
    })),
    adjustments: adjustments
      .filter((a) => parsePesosToCents(a.amountText) != null)
      .map((a) => {
        const cents = parsePesosToCents(a.amountText)!;
        return {
          kind: a.kind,
          label: a.label.trim() || a.kind.replace("_", " "),
          // Discounts are always stored negative, however they were typed.
          amountCents: a.kind === "discount" ? -Math.abs(cents) : cents,
        };
      }),
  });

  const save = useMutation({
    mutationFn: () =>
      isEditing
        ? api<Receipt>(`/api/receipts/${receiptId}`, { method: "PATCH", body: buildBody() })
        : api<Receipt>("/api/receipts", { method: "POST", body: buildBody() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["event", eventId] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["balances"] });
      router.back();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Failed to save"),
  });

  const deleteReceipt = useMutation({
    mutationFn: () => api(`/api/receipts/${receiptId}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["event", eventId] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["balances"] });
      router.back();
    },
  });

  if (!event || !hydrated) return <LoadingScreen />;

  // ---------- render ----------

  return (
    <>
      <Stack.Screen options={{ title: isEditing ? "Edit Receipt" : "New Receipt" }} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={{ flex: 1, backgroundColor: colors.bg }}
          contentContainerStyle={{ padding: 16, paddingBottom: 64 }}
          keyboardShouldPersistTaps="handled"
        >
          <ErrorBanner message={error} />
          {scanConfidence === "low" ? (
            <ErrorBanner message="The scan wasn't confident about this receipt — double-check everything." />
          ) : null}

          <Field label="Store (optional)" value={storeName} onChangeText={setStoreName} placeholder="Mang Inasal" />
          <Field
            label="Date (optional, YYYY-MM-DD)"
            value={receiptDate}
            onChangeText={setReceiptDate}
            placeholder="2026-06-12"
          />

          {/* ---------------- items ---------------- */}
          <Text style={styles.heading}>Items</Text>
          {items.map((item, index) => {
            const validity = itemValidity(item);
            const amountCents = parsePesosToCents(item.amountText);
            const percentSum = item.shares.reduce((acc, s) => acc + (Number(s.percentText) || 0), 0);
            const preview =
              amountCents != null && validity !== "unassigned"
                ? previewSplit(
                    amountCents,
                    item.shares.map((s) => ({
                      personId: s.personId,
                      sharePercent: Number(s.percentText) || 0,
                    })),
                  )
                : {};

            return (
              <Card key={item.key} style={validity !== "ok" ? styles.invalidCard : undefined}>
                <View style={styles.itemHeaderRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    placeholder="Item name"
                    placeholderTextColor={colors.muted}
                    value={item.name}
                    onChangeText={(name) => updateItem(item.key, { name })}
                  />
                  <TextInput
                    style={[styles.input, styles.amountInput]}
                    placeholder="0.00"
                    placeholderTextColor={colors.muted}
                    keyboardType="decimal-pad"
                    value={item.amountText}
                    onChangeText={(amountText) => updateItem(item.key, { amountText })}
                  />
                </View>

                {/* participant chips: tap to include/exclude */}
                <View style={styles.chips}>
                  {participants.map((p) => (
                    <Chip
                      key={p.personId}
                      label={p.name}
                      selected={item.shares.some((s) => s.personId === p.personId)}
                      onPress={() => togglePerson(item, p.personId)}
                    />
                  ))}
                </View>

                {/* % editor: free edit, flag-only validation */}
                {item.shares.length > 1
                  ? item.shares.map((share) => {
                      const person = participants.find((p) => p.personId === share.personId);
                      return (
                        <View key={share.personId} style={styles.shareRow}>
                          <Text style={{ flex: 1, color: colors.text }}>{person?.name ?? "?"}</Text>
                          <TextInput
                            style={[styles.input, styles.percentInput]}
                            keyboardType="decimal-pad"
                            value={share.percentText}
                            onChangeText={(t) => setSharePercent(item, share.personId, t)}
                          />
                          <Text style={{ color: colors.muted, width: 18 }}>%</Text>
                          <Text style={styles.shareAmount}>
                            {formatCentavos(preview[share.personId] ?? 0)}
                          </Text>
                        </View>
                      );
                    })
                  : null}

                {/* status line: red when ≠ 100% or unassigned */}
                {validity === "unassigned" ? (
                  <Text style={styles.invalidText}>Tap a name to assign this item</Text>
                ) : item.shares.length > 1 ? (
                  <Text style={validity === "ok" ? styles.okText : styles.invalidText}>
                    {percentSum.toFixed(3).replace(/\.?0+$/, "")}% of 100%
                  </Text>
                ) : null}

                <View style={styles.itemFooter}>
                  <Pressable onPress={() => moveItem(item.key, -1)} disabled={index === 0}>
                    <Text style={[styles.footerAction, index === 0 && { opacity: 0.3 }]}>↑</Text>
                  </Pressable>
                  <Pressable onPress={() => moveItem(item.key, 1)} disabled={index === items.length - 1}>
                    <Text style={[styles.footerAction, index === items.length - 1 && { opacity: 0.3 }]}>↓</Text>
                  </Pressable>
                  <View style={{ flex: 1 }} />
                  <Pressable onPress={() => deleteItem(item.key)}>
                    <Text style={[styles.footerAction, { color: colors.danger }]}>Delete</Text>
                  </Pressable>
                </View>
              </Card>
            );
          })}
          <Button title="+ Add item" variant="secondary" onPress={addItem} />

          {/* ---------------- adjustments ---------------- */}
          <Text style={styles.heading}>Adjustments</Text>
          {adjustments.map((adjustment) => (
            <Card key={adjustment.key}>
              <View style={styles.itemHeaderRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="Label"
                  placeholderTextColor={colors.muted}
                  value={adjustment.label}
                  onChangeText={(label) =>
                    setAdjustments((prev) =>
                      prev.map((a) => (a.key === adjustment.key ? { ...a, label } : a)),
                    )
                  }
                />
                <TextInput
                  style={[styles.input, styles.amountInput]}
                  placeholder="0.00"
                  placeholderTextColor={colors.muted}
                  keyboardType="decimal-pad"
                  value={adjustment.amountText}
                  onChangeText={(amountText) =>
                    setAdjustments((prev) =>
                      prev.map((a) => (a.key === adjustment.key ? { ...a, amountText } : a)),
                    )
                  }
                />
              </View>
              <View style={styles.itemFooter}>
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  {adjustment.kind.replace("_", " ")}
                  {adjustment.kind === "discount" ? " (subtracted)" : ""}
                </Text>
                <View style={{ flex: 1 }} />
                <Pressable
                  onPress={() =>
                    setAdjustments((prev) => prev.filter((a) => a.key !== adjustment.key))
                  }
                >
                  <Text style={[styles.footerAction, { color: colors.danger }]}>Delete</Text>
                </Pressable>
              </View>
            </Card>
          ))}
          <View style={styles.chips}>
            {ADJUSTMENT_PRESETS.map((preset) => (
              <Chip
                key={preset.kind}
                label={`+ ${preset.label}`}
                selected={false}
                onPress={() =>
                  setAdjustments((prev) => [
                    ...prev,
                    { key: nextKey(), kind: preset.kind, label: preset.label, amountText: "" },
                  ])
                }
              />
            ))}
          </View>

          {/* ---------------- payer ---------------- */}
          <Text style={styles.heading}>Who paid this receipt?</Text>
          <View style={styles.chips}>
            {participants.map((p) => (
              <Chip
                key={p.personId}
                label={p.name}
                selected={payerId === p.personId}
                onPress={() => setPayerId(p.personId)}
              />
            ))}
          </View>

          {/* ---------------- totals strip ---------------- */}
          <Card>
            <View style={styles.totalsRow}>
              <Text style={{ color: colors.muted }}>Items</Text>
              <Text style={styles.totalsValue}>{formatCentavos(itemsTotalCents)}</Text>
            </View>
            <View style={styles.totalsRow}>
              <Text style={{ color: colors.muted }}>Adjustments</Text>
              <Text style={styles.totalsValue}>{formatCentavos(adjustmentsTotalCents)}</Text>
            </View>
            <View style={[styles.totalsRow, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }]}>
              <Text style={{ fontWeight: "700", color: colors.text }}>Total</Text>
              <Text style={[styles.totalsValue, { fontSize: 17 }]}>{formatCentavos(grandTotalCents)}</Text>
            </View>
            <View style={[styles.totalsRow, { alignItems: "center" }]}>
              <Text style={{ color: colors.muted }}>Printed total</Text>
              <TextInput
                style={[styles.input, styles.amountInput]}
                placeholder="0.00"
                placeholderTextColor={colors.muted}
                keyboardType="decimal-pad"
                value={printedTotalText}
                onChangeText={setPrintedTotalText}
              />
            </View>
            {printedMismatch ? (
              <ErrorBanner
                message={`Scanned total ${formatCentavos(grandTotalCents)} doesn't match printed total ${formatCentavos(printedTotalCents!)} — please review.`}
              />
            ) : null}
          </Card>

          <Button
            title={isEditing ? "Save changes" : "Save receipt"}
            onPress={() => save.mutate()}
            loading={save.isPending}
            disabled={!canSave}
          />
          {!canSave ? (
            <Text style={[styles.invalidText, { textAlign: "center", marginTop: 8 }]}>
              {payerId == null
                ? "Pick who paid before saving."
                : items.length === 0
                  ? "Add at least one item."
                  : "Every item needs people assigned and percentages totalling 100%."}
            </Text>
          ) : null}

          {isEditing ? (
            <View style={{ marginTop: 12 }}>
              <Button
                title="Delete receipt"
                variant="danger"
                onPress={() =>
                  Alert.alert("Delete receipt?", "This can't be undone.", [
                    { text: "Cancel", style: "cancel" },
                    { text: "Delete", style: "destructive", onPress: () => deleteReceipt.mutate() },
                  ])
                }
              />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 15, fontWeight: "700", color: colors.text, marginVertical: 10 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    backgroundColor: colors.card,
    color: colors.text,
  },
  amountInput: { width: 96, textAlign: "right" },
  percentInput: { width: 76, textAlign: "right" },
  itemHeaderRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 10 },
  shareRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
  shareAmount: { width: 86, textAlign: "right", color: colors.muted, fontVariant: ["tabular-nums"] },
  invalidCard: { borderColor: colors.danger },
  invalidText: { color: colors.danger, fontSize: 13, fontWeight: "600" },
  okText: { color: colors.green, fontSize: 13, fontWeight: "600" },
  itemFooter: { flexDirection: "row", alignItems: "center", gap: 18, marginTop: 8 },
  footerAction: { color: colors.primary, fontWeight: "700", fontSize: 15 },
  totalsRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  totalsValue: { fontWeight: "700", color: colors.text, fontVariant: ["tabular-nums"] },
});
