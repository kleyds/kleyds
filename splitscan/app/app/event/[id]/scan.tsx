/**
 * Add Receipt → Scan.
 *
 * Take a photo (or pick one), downscale it to ≤1600px JPEG ~80% so uploads
 * stay small, POST it to the backend, and land on the Item Editor pre-filled
 * with the draft the model extracted. The scan is only a STARTING POINT —
 * everything is editable, and "Enter manually" skips it entirely.
 *
 * The OpenAI call happens on the SERVER. This screen only uploads a photo.
 */
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Button, colors, ErrorBanner } from "@/components/ui";
import { api } from "@/lib/api";
import { stashDraft } from "@/lib/draft";
import type { ScanResponse } from "@/lib/types";

export default function ScanScreen() {
  const { id: eventId } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickerOptions: ImagePicker.ImagePickerOptions = {
    mediaTypes: "images",
    quality: 1, // full quality here; we compress in the resize step below
  };

  const scan = async (asset: ImagePicker.ImagePickerAsset) => {
    setBusy(true);
    setError(null);
    try {
      // Downscale to ~1600px max dimension, JPEG 80% (§6.1).
      const resized = await ImageManipulator.manipulateAsync(
        asset.uri,
        asset.width > 1600 || asset.height > 1600
          ? [{ resize: asset.width >= asset.height ? { width: 1600 } : { height: 1600 } }]
          : [],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG },
      );

      // React Native FormData takes {uri, name, type} for files.
      const form = new FormData();
      form.append("eventId", eventId);
      form.append("image", {
        uri: resized.uri,
        name: "receipt.jpg",
        type: "image/jpeg",
      } as unknown as Blob);

      const result = await api<ScanResponse>("/api/receipts/scan", {
        method: "POST",
        body: form,
      });

      stashDraft(result);
      router.replace(`/event/${eventId}/receipt`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed — you can still enter items manually.");
    } finally {
      setBusy(false);
    }
  };

  const takePhoto = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError("Camera permission denied — pick from the photo library instead.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync(pickerOptions);
    if (!result.canceled && result.assets[0]) await scan(result.assets[0]);
  };

  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync(pickerOptions);
    if (!result.canceled && result.assets[0]) await scan(result.assets[0]);
  };

  if (busy) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 16, color: colors.muted, textAlign: "center" }}>
          Reading the receipt…{"\n"}This usually takes a few seconds.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ErrorBanner message={error} />
      <Text style={styles.hint}>
        Snap the bill — printed receipt or handwritten karinderia order slip. You'll review and
        edit every item before anything is saved.
      </Text>
      <View style={{ gap: 12 }}>
        <Button title="📷  Take a photo" onPress={takePhoto} />
        <Button title="🖼  Choose from library" onPress={pickImage} />
        <Button
          title="Skip scan, enter manually"
          variant="secondary"
          onPress={() => router.replace(`/event/${eventId}/receipt`)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 20, justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg, padding: 24 },
  hint: { color: colors.muted, textAlign: "center", marginBottom: 24, fontSize: 15, lineHeight: 22 },
});
