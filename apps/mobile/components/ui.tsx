import type { ReactNode } from "react";
import {
  ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle,
} from "react-native";
import { color, radius, space } from "../lib/theme";

export function Button({ label, onPress, kind = "secondary", busy, disabled, style }: {
  label: string; onPress: () => void; kind?: "primary" | "secondary" | "quiet" | "danger"; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.button, kind === "primary" && styles.primary, kind === "quiet" && styles.quiet, (pressed || disabled) && styles.dim, style]}
    >
      {busy ? <ActivityIndicator color={color.text} /> : <Text style={[styles.buttonText, kind === "danger" && { color: color.danger }]}>{label}</Text>}
    </Pressable>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.chip, selected && styles.chipOn]}>
      <Text style={[styles.chipText, selected && { color: color.background }]}>{label}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, style, ...input } = props;
  return <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={color.muted} style={[styles.field, style]} {...input} />;
}

export function Poster({ url, title, size = 52 }: { url?: string | null; title: string; size?: number }) {
  const box = { width: size, height: size * 1.5, borderRadius: radius };
  return url
    ? <Image source={{ uri: url }} style={[box, { backgroundColor: color.raised }]} accessibilityIgnoresInvertColors />
    : <View style={[box, styles.placeholder]}><Text style={styles.placeholderText}>{title.slice(0, 2).toUpperCase()}</Text></View>;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.section}><Text accessibilityRole="header" style={styles.heading}>{title}</Text>{children}</View>;
}

/** The one loading, empty and error state used on every screen. */
export function Message({ title, detail, busy, action }: { title: string; detail?: string; busy?: boolean; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.message} accessibilityLiveRegion="polite">
      {busy && <ActivityIndicator color={color.text} size="large" />}
      <Text style={styles.messageTitle}>{title}</Text>
      {detail && <Text style={styles.messageDetail}>{detail}</Text>}
      {action && <Button label={action.label} onPress={action.onPress} />}
    </View>
  );
}

export const text = StyleSheet.create({
  title: { color: color.text, fontSize: 20, fontWeight: "700" },
  item: { color: color.text, fontSize: 15, fontWeight: "600" },
  body: { color: color.text, fontSize: 14, lineHeight: 20 },
  muted: { color: color.muted, fontSize: 13, lineHeight: 18 },
  warning: { color: color.warning, fontSize: 13, fontWeight: "600" },
  error: { color: color.danger, fontSize: 13 },
});

const styles = StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: space.lg, borderRadius: radius, alignItems: "center", justifyContent: "center", backgroundColor: color.raised },
  primary: { backgroundColor: color.primary },
  quiet: { backgroundColor: "transparent" },
  dim: { opacity: 0.6 },
  buttonText: { color: color.text, fontSize: 15, fontWeight: "600" },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, justifyContent: "center", borderWidth: 1, borderColor: color.border },
  chipOn: { backgroundColor: color.text, borderColor: color.text },
  chipText: { color: color.text, fontSize: 13, fontWeight: "500" },
  field: { minHeight: 48, borderWidth: 1, borderColor: color.border, borderRadius: radius, paddingHorizontal: space.md, color: color.text, fontSize: 16, backgroundColor: color.card },
  placeholder: { backgroundColor: color.raised, alignItems: "center", justifyContent: "center" },
  placeholderText: { color: color.muted, fontWeight: "700" },
  section: { gap: space.sm },
  heading: { color: color.text, fontSize: 16, fontWeight: "700" },
  message: { alignItems: "center", justifyContent: "center", gap: space.md, padding: 32, flexGrow: 1 },
  messageTitle: { color: color.text, fontSize: 17, fontWeight: "600", textAlign: "center" },
  messageDetail: { color: color.muted, fontSize: 14, lineHeight: 20, textAlign: "center" },
});
