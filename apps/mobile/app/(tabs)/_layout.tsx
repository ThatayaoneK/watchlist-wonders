import { useState } from "react";
import { Tabs } from "expo-router";
import { DockContext } from "../../components/Dock";
import { SelectionProvider } from "../../components/Selection";
import { TabBar } from "../../components/TabBar";
import { color } from "../../lib/theme";

export default function TabsLayout() {
  const [dock, setDock] = useState(110);
  return (
    <SelectionProvider>
    <DockContext.Provider value={dock}>
      <Tabs tabBar={(props) => <TabBar {...props} onHeight={setDock} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: color.background } }}>
        <Tabs.Screen name="index" options={{ title: "Library" }} />
        <Tabs.Screen name="collections" options={{ title: "Collections" }} />
        <Tabs.Screen name="captures" options={{ title: "Save history" }} />
        <Tabs.Screen name="settings" options={{ title: "Settings" }} />
      </Tabs>
    </DockContext.Provider>
    </SelectionProvider>
  );
}
