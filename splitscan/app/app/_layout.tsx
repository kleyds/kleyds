/**
 * Root layout — runs on every screen (Expo Router wraps the whole app in
 * this, like an App.tsx). Sets up React Query + auth, and redirects between
 * the signed-out (auth) group and the signed-in screens.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect } from "react";
import { LoadingScreen } from "@/components/ui";
import { AuthProvider, useAuth } from "@/lib/auth";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 15_000 },
  },
});

function RootNavigator() {
  const { status } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  // Gate: signed-out users can only see the (auth) group, signed-in users
  // never see it.
  useEffect(() => {
    if (status === "loading") return;
    const inAuthGroup = segments[0] === "(auth)";
    if (status === "signedOut" && !inAuthGroup) {
      router.replace("/(auth)/login");
    } else if (status === "signedIn" && inAuthGroup) {
      router.replace("/(tabs)");
    }
  }, [status, segments, router]);

  if (status === "loading") return <LoadingScreen />;

  return (
    <Stack screenOptions={{ headerTintColor: "#0F766E" }}>
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="event/new" options={{ title: "New Event", presentation: "modal" }} />
      <Stack.Screen name="event/[id]/index" options={{ title: "Event" }} />
      <Stack.Screen name="event/[id]/scan" options={{ title: "Add Receipt" }} />
      <Stack.Screen name="event/[id]/receipt" options={{ title: "Receipt" }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </AuthProvider>
    </QueryClientProvider>
  );
}
