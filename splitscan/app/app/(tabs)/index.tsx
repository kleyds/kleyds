/**
 * Home: the events list. Each row shows title, date, people count and the
 * event's total. The floating + button starts a new event.
 */
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import React from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Card, colors, EmptyState, ErrorBanner, LoadingScreen } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { EventSummary } from "@/lib/types";

export default function EventsScreen() {
  const router = useRouter();
  const { logout } = useAuth();

  const { data, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ["events"],
    queryFn: () => api<EventSummary[]>("/api/events"),
  });

  if (isLoading) return <LoadingScreen />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={data ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 96 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
        ListHeaderComponent={
          error ? <ErrorBanner message={error instanceof Error ? error.message : "Failed to load"} /> : null
        }
        ListEmptyComponent={
          <EmptyState
            title="No events yet"
            hint="Tap + to create one — e.g. “Dinner at Mang Inasal”."
          />
        }
        renderItem={({ item }) => (
          <Pressable onPress={() => router.push(`/event/${item.id}`)}>
            <Card>
              <View style={styles.rowBetween}>
                <Text style={styles.title}>{item.title}</Text>
                {item.settled ? <Text style={styles.settledBadge}>settled</Text> : null}
              </View>
              <View style={[styles.rowBetween, { marginTop: 6 }]}>
                <Text style={{ color: colors.muted }}>
                  {item.eventDate ?? "no date"} · {item.participantCount}{" "}
                  {item.participantCount === 1 ? "person" : "people"} · {item.receiptCount}{" "}
                  {item.receiptCount === 1 ? "receipt" : "receipts"}
                </Text>
                <Text style={{ fontWeight: "700", color: colors.text }}>
                  {item.total.amountDisplay}
                </Text>
              </View>
            </Card>
          </Pressable>
        )}
        ListFooterComponent={
          <Pressable onPress={logout} style={{ marginTop: 24, alignSelf: "center" }}>
            <Text style={{ color: colors.muted }}>Log out</Text>
          </Pressable>
        }
      />

      {/* Floating action button -> New Event */}
      <Pressable style={styles.fab} onPress={() => router.push("/event/new")}>
        <Ionicons name="add" size={30} color="#fff" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { fontSize: 17, fontWeight: "700", color: colors.text, flexShrink: 1 },
  settledBadge: {
    color: colors.green,
    backgroundColor: "#F0FDF4",
    fontSize: 12,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
  },
  fab: {
    position: "absolute",
    right: 20,
    bottom: 28,
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
});
