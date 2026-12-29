import { Tabs } from "expo-router";
import { TabBar } from "../../components/TabBar";
import { color } from "../../lib/theme";

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: color.background } }}>
      <Tabs.Screen name="index" options={{ title: "Library" }} />
      <Tabs.Screen name="collections" options={{ title: "Collections" }} />
      <Tabs.Screen name="captures" options={{ title: "Save history" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings" }} />
    </Tabs>
  );
}
