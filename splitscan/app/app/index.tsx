import { Redirect } from "expo-router";
import React from "react";

/** Entry route — the root layout's auth gate decides where we really land. */
export default function Index() {
  return <Redirect href="/(tabs)" />;
}
