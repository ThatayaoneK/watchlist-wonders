import { useEffect, useState } from "react";
import { View } from "react-native";
import { Archivo_400Regular } from "@expo-google-fonts/archivo/400Regular";
import { Archivo_500Medium } from "@expo-google-fonts/archivo/500Medium";
import { Archivo_700Bold } from "@expo-google-fonts/archivo/700Bold";
import { Archivo_800ExtraBold } from "@expo-google-fonts/archivo/800ExtraBold";
import Feather from "@expo/vector-icons/Feather";
import { useFonts } from "expo-font";
import { Stack, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { onAuthStateChanged, type User } from "firebase/auth";
import { AuthGate } from "../components/AuthGate";
import { CaptureNotices } from "../components/CaptureNotices";
import { CaptureProvider } from "../components/CaptureProvider";
import { LibraryProvider } from "../components/LibraryProvider";
import { auth } from "../lib/firebase";
import { color, font } from "../lib/theme";

export default function RootLayout() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  const [fontsReady, fontsFailed] = useFonts({ Archivo_400Regular, Archivo_500Medium, Archivo_700Bold, Archivo_800ExtraBold, ...Feather.font });
  // The tab bar shows the notices itself, so that they sit above it.
  const inTabs = (useSegments() as string[])[0] === "(tabs)";

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: color.background }}>
      <SafeAreaProvider>
        <StatusBar style="light" />
        {user === undefined || !(fontsReady || fontsFailed) ? null : user ? (
          <LibraryProvider key={user.uid}>
            <CaptureProvider uid={user.uid}>
              <View style={{ flex: 1 }}>
                <Stack screenOptions={{
                  headerStyle: { backgroundColor: color.background }, headerTintColor: color.text, headerTitleStyle: { fontFamily: font.bold }, headerShadowVisible: false,
                  contentStyle: { backgroundColor: color.background },
                }}>
                  <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                  <Stack.Screen name="add" options={{ title: "Add to Watchmarks", presentation: "modal" }} />
                  <Stack.Screen name="bookmark/[id]" options={{ title: "", headerTransparent: true, headerStyle: { backgroundColor: "transparent" } }} />
                  <Stack.Screen name="capture/[status]" options={{ title: "Which title is this?" }} />
                </Stack>
              </View>
              {!inTabs && <CaptureNotices atBottom />}
            </CaptureProvider>
          </LibraryProvider>
        ) : <AuthGate />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
