import { useEffect, useState } from "react";
import { View } from "react-native";
import { Archivo_400Regular } from "@expo-google-fonts/archivo/400Regular";
import { Archivo_500Medium } from "@expo-google-fonts/archivo/500Medium";
import { Archivo_700Bold } from "@expo-google-fonts/archivo/700Bold";
import { Archivo_800ExtraBold } from "@expo-google-fonts/archivo/800ExtraBold";
import Feather from "@expo/vector-icons/Feather";
import { useFonts } from "expo-font";
import { Stack, useSegments, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { onAuthStateChanged, type User } from "firebase/auth";
import { AuthGate } from "../components/AuthGate";
import { CaptureNotices } from "../components/CaptureNotices";
import { CaptureProvider } from "../components/CaptureProvider";
import { LibraryProvider } from "../components/LibraryProvider";
import { ReminderProvider } from "../components/ReminderProvider";
import { Message } from "../components/ui";
import { auth } from "../lib/firebase";
import { matchAlarms } from "../lib/reminders";
import { color, font } from "../lib/theme";

/** Without this, an error while drawing any screen closes the whole app. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={{ flex: 1, backgroundColor: color.background }}>
      <Message title="Something went wrong" detail={`Nothing you saved is lost. If this keeps happening, send a screenshot of this: ${error.message.slice(0, 300)}`}
        action={{ label: "Try again", onPress: () => void retry() }} />
    </View>
  );
}

export default function RootLayout() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, (next) => {
    setUser(next);
    // The next person on this phone must not get the previous one's reminders.
    if (!next) void matchAlarms([], []);
  }), []);
  const [fontsReady, fontsFailed] = useFonts({ Archivo_400Regular, Archivo_500Medium, Archivo_700Bold, Archivo_800ExtraBold, ...Feather.font });
  // The tab bar shows the notices itself, so that they sit above it.
  const inTabs = (useSegments() as string[])[0] === "(tabs)";

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.background }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        {user === undefined || !(fontsReady || fontsFailed) ? null : user ? (
          <LibraryProvider key={user.uid}>
            <ReminderProvider uid={user.uid}>
            <CaptureProvider uid={user.uid}>
              <View style={{ flex: 1 }}>
                <Stack screenOptions={{
                  headerStyle: { backgroundColor: color.background }, headerTintColor: color.text, headerTitleStyle: { fontFamily: font.bold }, headerShadowVisible: false,
                  contentStyle: { backgroundColor: color.background },
                }}>
                  <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                  <Stack.Screen name="add" options={{ title: "Add to Watchmarks", presentation: "modal" }} />
                  <Stack.Screen name="bookmark/[id]" options={{ title: "", headerTransparent: true, headerStyle: { backgroundColor: "transparent" } }} />
                  <Stack.Screen name="tonight" options={{ title: "What to watch" }} />
                  <Stack.Screen name="notifications" options={{ title: "Notifications" }} />
                  <Stack.Screen name="profile" options={{ title: "Profile" }} />
                  <Stack.Screen name="password" options={{ title: "Password" }} />
                  <Stack.Screen name="offline" options={{ title: "Offline saving" }} />
                  <Stack.Screen name="remind/[id]" options={{ title: "Remind me", presentation: "modal" }} />
                  <Stack.Screen name="capture/[status]" options={{ title: "Which title is this?" }} />
                  <Stack.Screen name="post/[id]" options={{ title: "Shared post" }} />
                </Stack>
              </View>
              {!inTabs && <CaptureNotices />}
            </CaptureProvider>
            </ReminderProvider>
          </LibraryProvider>
        ) : <AuthGate />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
