/**
 * Event detail: receipts (payer + total each), per-person balances and the
 * settle-up transfer list — all computed server-side. "Add Receipt" goes to
 * the scan screen; tapping an existing receipt opens it in the Item Editor.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React from "react";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SettleUpList } from "@/components/SettleUpList";
import { Button, Card, colors, EmptyState, ErrorBanner, LoadingScreen } from "@/components/ui";
import { api } from "@/lib/api";
import type { EventDetail } from "@/lib/types";

export default function EventDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();

  const { data: event, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ["event", id],
    queryFn: () => api<EventDetail>(`/api/events/${id}`),
  });

  const toggleSettled = useMutation({
    mutationFn: () =>
      api<EventDetail>(`/api/events/${id}`, {
        method: "PATCH",
        body: { settled: !event?.settled },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["event", id] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });

  const deleteEvent = useMutation({
    mutationFn: () => api(`/api/events/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["balances"] });
      router.back();
    },
  });

  if (isLoading || !event) return <LoadingScreen />;

  const nameOf = (personId: string) =>
    event.participants.find((p) => p.personId === personId)?.name ?? "?";

  const confirmDelete = () =>
    Alert.alert("Delete event?", "This removes all its receipts too.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => deleteEvent.mutate() },
    ]);

  return (
    <>
      <Stack.Screen options={{ title: event.title }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
      >
        {error ? (
          <ErrorBanner message={error instanceof Error ? error.message : "Failed to load"} />
        ) : null}

        <Card>
          <View style={styles.rowBetween}>
            <Text style={{ color: colors.muted }}>
              {event.eventDate ?? "no date"} · {event.participants.map((p) => p.name).join(", ")}
            </Text>
            <Text style={{ fontWeight: "800", fontSize: 16, color: colors.text }}>
              {event.total.amountDisplay}
            </Text>
          </View>
        </Card>

        <Text style={styles.heading}>Receipts</Text>
        {event.receipts.length === 0 ? (
          <EmptyState title="No receipts yet" hint="Scan the bill or enter items manually." />
        ) : (
          event.receipts.map((receipt) => (
            <Pressable
              key={receipt.id}
              onPress={() => router.push(`/event/${id}/receipt?receiptId=${receipt.id}`)}
            >
              <Card style={!receipt.computed.valid ? styles.invalidCard : undefined}>
                <View style={styles.rowBetween}>
                  <Text style={{ fontWeight: "700", color: colors.text, flexShrink: 1 }}>
                    {receipt.storeName ?? "Receipt"}
                  </Text>
                  <Text style={{ fontWeight: "700", color: colors.text }}>
                    {receipt.computed.grandTotal.amountDisplay}
                  </Text>
                </View>
                <Text style={{ color: colors.muted, marginTop: 4 }}>
                  paid by {nameOf(receipt.payerPersonId)} · {receipt.items.length} items
                </Text>
                {!receipt.computed.valid ? (
                  <Text style={styles.invalidText}>⚠ Some items' shares don't total 100%</Text>
                ) : null}
                {receipt.computed.printedTotalMismatch ? (
                  <Text style={styles.invalidText}>
                    ⚠ Items {receipt.computed.grandTotal.amountDisplay} ≠ printed{" "}
                    {receipt.printedTotalDisplay}
                  </Text>
                ) : null}
              </Card>
            </Pressable>
          ))
        )}

        <View style={{ marginVertical: 10 }}>
          <Button title="Add Receipt" onPress={() => router.push(`/event/${id}/scan`)} />
        </View>

        <Card>
          <SettleUpList balances={event.balances} />
        </Card>

        <View style={{ gap: 10, marginTop: 8 }}>
          <Button
            title={event.settled ? "Mark as not settled" : "Mark as settled"}
            variant="secondary"
            onPress={() => toggleSettled.mutate()}
            loading={toggleSettled.isPending}
          />
          <Button title="Delete event" variant="danger" onPress={confirmDelete} />
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heading: { fontSize: 15, fontWeight: "700", color: colors.text, marginBottom: 8, marginTop: 4 },
  invalidCard: { borderColor: colors.danger, backgroundColor: colors.dangerBg },
  invalidText: { color: colors.danger, marginTop: 6, fontSize: 13, fontWeight: "600" },
});
