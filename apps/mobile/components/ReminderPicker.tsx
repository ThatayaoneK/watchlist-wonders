import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { reminderLabel, reminderPresets } from "@watchmarks/shared/reminders";
import { Chip, text } from "./ui";
import { useUsualTime } from "../lib/choices";
import { space } from "../lib/theme";

export const pick = (mode: "date" | "time", value: Date): Promise<Date | null> => new Promise((resolve) => DateTimePickerAndroid.open({
  mode, value, ...(mode === "date" ? { minimumDate: new Date() } : {}),
  onChange: (event, date) => resolve(event.type === "set" && date ? date : null),
}));

/** One tap for the usual evenings, or any day and time. `null` means no reminder. */
export function ReminderPicker({ value, onChange }: { value: Date | null; onChange: (at: Date | null) => void }) {
  const [late, setLate] = useState(false);
  const now = new Date();
  const [usual] = useUsualTime();
  const presets = reminderPresets(now, usual);
  const custom = value !== null && !presets.some((preset) => preset.at.getTime() === value.getTime());
  const choose = async () => {
    const start = value ?? presets[0].at;
    const day = await pick("date", start);
    const time = day && await pick("time", start);
    if (!time) return;
    const at = new Date(day);
    at.setHours(time.getHours(), time.getMinutes(), 0, 0);
    setLate(at <= new Date());
    if (at > new Date()) onChange(at);
  };
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.wrap}>
        <Chip icon="bell-off" label="No reminder" selected={value === null} onPress={() => { setLate(false); onChange(null); }} />
        {presets.map((preset) => <Chip key={preset.label} label={preset.label} selected={value?.getTime() === preset.at.getTime()} onPress={() => { setLate(false); onChange(preset.at); }} />)}
        {Platform.OS === "android" && <Chip icon="clock" label="Pick a time" selected={custom} onPress={() => void choose()} />}
      </View>
      {late ? <Text accessibilityLiveRegion="polite" style={text.error}>That time has passed. Choose a later one.</Text>
        : value && <Text style={text.muted}>Your phone will remind you: {reminderLabel(value, now)}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm } });
