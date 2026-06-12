/**
 * The settle-up output: per-person net balances plus the minimal transfer
 * list ("JR pays Maria ₱240.00"). Used by both the event detail screen and
 * the global Balances tab — the math itself comes precomputed from the API.
 */
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Balances } from "@/lib/types";
import { colors, EmptyState } from "./ui";

export function SettleUpList({ balances }: { balances: Balances }) {
  const hasAnything = balances.perPerson.some((p) => p.net.amountCents !== 0);

  return (
    <View>
      <Text style={styles.heading}>Balances</Text>
      {balances.perPerson.length === 0 ? (
        <EmptyState title="No balances yet" hint="Add a receipt to see who owes whom." />
      ) : (
        balances.perPerson.map((p) => (
          <View key={p.personId} style={styles.row}>
            <Text style={styles.name}>{p.name}</Text>
            <Text
              style={{
                fontWeight: "700",
                color:
                  p.net.amountCents > 0
                    ? colors.green
                    : p.net.amountCents < 0
                      ? colors.danger
                      : colors.muted,
              }}
            >
              {p.net.amountCents > 0 ? `gets ${p.net.amountDisplay}` : null}
              {p.net.amountCents < 0 ? `owes ${p.net.amountDisplay.replace("-", "")}` : null}
              {p.net.amountCents === 0 ? "settled" : null}
            </Text>
          </View>
        ))
      )}

      <Text style={[styles.heading, { marginTop: 16 }]}>Settle up</Text>
      {!hasAnything ? (
        <Text style={{ color: colors.muted }}>Everyone is settled. 🎉</Text>
      ) : (
        balances.transfers.map((t, index) => (
          <View key={`${t.fromPersonId}-${t.toPersonId}-${index}`} style={styles.transferRow}>
            <Text style={{ fontSize: 15, color: colors.text }}>
              <Text style={{ fontWeight: "700" }}>{t.fromName}</Text> pays{" "}
              <Text style={{ fontWeight: "700" }}>{t.toName}</Text>
            </Text>
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.primary }}>
              {t.amountDisplay}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 15, fontWeight: "700", color: colors.text, marginBottom: 8 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  name: { fontSize: 15, color: colors.text },
  transferRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#F0FDFA",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
});
