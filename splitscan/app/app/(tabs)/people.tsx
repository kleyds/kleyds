/**
 * People: the reusable contacts you split bills with. Add, rename, archive.
 * Archiving (not deleting) keeps old receipts and balances intact — the same
 * "Maria" is referenced across every event she appears in.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import React, { useState } from "react";
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Button, Card, colors, EmptyState, ErrorBanner, LoadingScreen } from "@/components/ui";
import { api } from "@/lib/api";
import type { Person } from "@/lib/types";

export default function PeopleScreen() {
  const queryClient = useQueryClient();
  const [newName, setNewName] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["people"],
    queryFn: () => api<Person[]>("/api/people"),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["people"] });
    queryClient.invalidateQueries({ queryKey: ["events"] });
  };

  const addPerson = useMutation({
    mutationFn: (name: string) => api<Person>("/api/people", { method: "POST", body: { name } }),
    onSuccess: () => {
      setNewName("");
      invalidate();
    },
  });

  const patchPerson = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; archived?: boolean }) =>
      api<Person>(`/api/people/${id}`, { method: "PATCH", body }),
    onSuccess: invalidate,
  });

  const rename = (person: Person) => {
    // Alert.prompt is iOS-only; Android users can archive + re-add instead.
    if (Platform.OS === "ios") {
      Alert.prompt(
        "Rename",
        `New name for ${person.name}:`,
        (name) => {
          if (name?.trim()) patchPerson.mutate({ id: person.id, name: name.trim() });
        },
        "plain-text",
        person.name,
      );
    } else {
      Alert.alert("Rename", "Renaming via long-press is iOS-only for now — archive and re-add instead.");
    }
  };

  if (isLoading) return <LoadingScreen />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={data ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ padding: 16 }}
        ListHeaderComponent={
          <>
            {error ? (
              <ErrorBanner message={error instanceof Error ? error.message : "Failed to load"} />
            ) : null}
            <Card>
              <Text style={styles.label}>Add a person</Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Maria"
                  placeholderTextColor={colors.muted}
                  value={newName}
                  onChangeText={setNewName}
                  onSubmitEditing={() => newName.trim() && addPerson.mutate(newName.trim())}
                />
                <Button
                  title="Add"
                  onPress={() => addPerson.mutate(newName.trim())}
                  disabled={!newName.trim()}
                  loading={addPerson.isPending}
                />
              </View>
            </Card>
          </>
        }
        ListEmptyComponent={
          <EmptyState title="No people yet" hint="Add the friends you usually split bills with." />
        }
        renderItem={({ item }) => (
          <Pressable onLongPress={() => rename(item)}>
            <Card style={item.archived ? { opacity: 0.5 } : undefined}>
              <View style={styles.row}>
                <Text style={styles.name}>
                  {item.name}
                  {item.archived ? "  (archived)" : ""}
                </Text>
                <Pressable
                  onPress={() => patchPerson.mutate({ id: item.id, archived: !item.archived })}
                >
                  <Text style={{ color: colors.primary, fontWeight: "600" }}>
                    {item.archived ? "Restore" : "Archive"}
                  </Text>
                </Pressable>
              </View>
            </Card>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: "600", color: colors.muted, marginBottom: 6 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 16,
    color: colors.text,
  },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { fontSize: 16, color: colors.text, fontWeight: "500" },
});
