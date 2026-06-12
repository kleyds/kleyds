/**
 * New Event: title, optional date, and a multi-select of participants from
 * your People — with an inline "add new person" so you never have to leave
 * the screen.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Button, Chip, colors, ErrorBanner, Field, LoadingScreen } from "@/components/ui";
import { api } from "@/lib/api";
import type { EventDetail, Person } from "@/lib/types";

export default function NewEventScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState(""); // YYYY-MM-DD, optional
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newPersonName, setNewPersonName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: people, isLoading } = useQuery({
    queryKey: ["people"],
    queryFn: () => api<Person[]>("/api/people"),
  });

  const addPerson = useMutation({
    mutationFn: (name: string) => api<Person>("/api/people", { method: "POST", body: { name } }),
    onSuccess: (person) => {
      queryClient.invalidateQueries({ queryKey: ["people"] });
      setSelected((prev) => new Set(prev).add(person.id)); // auto-select the new person
      setNewPersonName("");
    },
  });

  const createEvent = useMutation({
    mutationFn: () =>
      api<EventDetail>("/api/events", {
        method: "POST",
        body: {
          title: title.trim(),
          eventDate: /^\d{4}-\d{2}-\d{2}$/.test(eventDate.trim()) ? eventDate.trim() : null,
          participantPersonIds: [...selected],
        },
      }),
    onSuccess: (event) => {
      queryClient.invalidateQueries({ queryKey: ["events"] });
      router.replace(`/event/${event.id}`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Failed to create event"),
  });

  if (isLoading) return <LoadingScreen />;

  const toggle = (personId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  };

  const activePeople = (people ?? []).filter((p) => !p.archived);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <ErrorBanner message={error} />

      <Field
        label="Title"
        value={title}
        onChangeText={setTitle}
        placeholder="Dinner at Mang Inasal"
      />
      <Field
        label="Date (optional, YYYY-MM-DD)"
        value={eventDate}
        onChangeText={setEventDate}
        placeholder="2026-06-12"
        keyboardType="numbers-and-punctuation"
      />

      <Text style={styles.label}>Who's in? ({selected.size} selected)</Text>
      <View style={styles.chips}>
        {activePeople.map((p) => (
          <Chip key={p.id} label={p.name} selected={selected.has(p.id)} onPress={() => toggle(p.id)} />
        ))}
        {activePeople.length === 0 ? (
          <Text style={{ color: colors.muted }}>No people yet — add one below.</Text>
        ) : null}
      </View>

      <View style={styles.addRow}>
        <TextInput
          style={styles.input}
          placeholder="Add new person…"
          placeholderTextColor={colors.muted}
          value={newPersonName}
          onChangeText={setNewPersonName}
          onSubmitEditing={() => newPersonName.trim() && addPerson.mutate(newPersonName.trim())}
        />
        <Button
          title="Add"
          variant="secondary"
          onPress={() => addPerson.mutate(newPersonName.trim())}
          disabled={!newPersonName.trim()}
          loading={addPerson.isPending}
        />
      </View>

      <Button
        title="Create event"
        onPress={() => createEvent.mutate()}
        loading={createEvent.isPending}
        disabled={!title.trim() || selected.size === 0}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: "600", color: colors.muted, marginBottom: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 },
  addRow: { flexDirection: "row", gap: 8, marginBottom: 20 },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.text,
  },
});
