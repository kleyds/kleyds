/**
 * Global Balances tab: the running settle-up across ALL events, by person.
 * "Maria" here is the sum of every event Maria appears in.
 */
import { useQuery } from "@tanstack/react-query";
import React from "react";
import { RefreshControl, ScrollView } from "react-native";
import { SettleUpList } from "@/components/SettleUpList";
import { Card, colors, ErrorBanner, LoadingScreen } from "@/components/ui";
import { api } from "@/lib/api";
import type { Balances } from "@/lib/types";

export default function BalancesScreen() {
  const { data, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ["balances"],
    queryFn: () => api<Balances>("/api/balances"),
  });

  if (isLoading || !data) return <LoadingScreen />;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
    >
      {error ? (
        <ErrorBanner message={error instanceof Error ? error.message : "Failed to load"} />
      ) : null}
      <Card>
        <SettleUpList balances={data} />
      </Card>
    </ScrollView>
  );
}
