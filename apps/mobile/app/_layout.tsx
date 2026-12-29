import { useEffect, useState } from "react";
import { View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { onAuthStateChanged, type User } from "firebase/auth";
import { AuthGate } from "../components/AuthGate";
import { CaptureNotices } from "../components/CaptureNotices";
import { CaptureProvider } from "../components/CaptureProvider";
import { LibraryProvider } from "../components/LibraryProvider";
import { auth } from "../lib/firebase";
import { color } from "../lib/theme";

export default function RootLayout() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.background }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        {user === undefined ? null : user ? (
          <LibraryProvider key={user.uid}>
            <CaptureProvider uid={user.uid}>
              <View style={{ flex: 1 }}>
                <Stack screenOptions={{ headerStyle: { backgroundColor: color.background }, headerTintColor: color.text, contentStyle: { backgroundColor: color.background } }}>
                  <Stack.Screen name="index" options={{ title: "Watchmarks" }} />
                  <Stack.Screen name="bookmark/[id]" options={{ title: "Saved item" }} />
                  <Stack.Screen name="capture/[status]" options={{ title: "Which title is this?" }} />
                  <Stack.Screen name="collections" options={{ title: "Collections" }} />
                  <Stack.Screen name="captures" options={{ title: "Save history" }} />
                  <Stack.Screen name="settings" options={{ title: "Settings" }} />
                </Stack>
              </View>
              <CaptureNotices />
            </CaptureProvider>
          </LibraryProvider>
        ) : <AuthGate />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
