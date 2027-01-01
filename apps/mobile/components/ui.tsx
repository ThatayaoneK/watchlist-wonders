import type { ComponentProps, ReactNode } from "react";
import {
  ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { color, font, radius, space } from "../lib/theme";

export type IconName = ComponentProps<typeof Feather>["name"];

export function Button({ label, onPress, kind = "secondary", icon, busy, disabled, style }: {
  label: string; onPress: () => void; kind?: "primary" | "secondary" | "quiet" | "danger" | "light"; icon?: IconName | ReactNode; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const ink = kind === "danger" ? color.danger : kind === "light" ? "#1f2937" : color.text;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [styles.button, styles[kind], (pressed || disabled) && styles.dim, style]}
    >
      {busy ? <ActivityIndicator color={ink} /> : (
        <>
          {typeof icon === "string" ? <Feather name={icon as IconName} size={17} color={ink} /> : icon}
          <Text style={[styles.buttonText, { color: ink }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, tint = color.text, selected, style }: { icon: IconName; label: string; onPress: () => void; tint?: string; selected?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.iconButton, selected && styles.chipOn, pressed && styles.dim, style]}>
      <Feather name={icon} size={19} color={selected ? color.background : tint} />
    </Pressable>
  );
}

export function Chip({ label, selected, icon, onPress }: { label: string; selected?: boolean; icon?: IconName; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.chip, selected && styles.chipOn, pressed && styles.dim]}>
      {icon && <Feather name={icon} size={14} color={selected ? color.background : color.muted} />}
      <Text style={[styles.chipText, selected && { color: color.background }]}>{label}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string; icon?: IconName; children?: ReactNode }) {
  const { label, style, icon, children, ...input } = props;
  return (
    <View style={styles.field}>
      {icon && <Feather name={icon} size={18} color={color.muted} />}
      <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={color.muted} cursorColor={color.primary} selectionColor={color.primary} style={[styles.input, style]} {...input} />
      {children}
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.section}><Text accessibilityRole="header" style={text.heading}>{title}</Text>{children}</View>;
}

/** The faint red light at the top of every main screen, as on the web. */
export function Glow() {
  return <LinearGradient pointerEvents="none" colors={["rgba(229,9,20,0.16)", "rgba(229,9,20,0.04)", "rgba(229,9,20,0)"]} style={styles.glow} />;
}

export function ScreenHeader({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + space.lg }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text accessibilityRole="header" style={text.screen}>{title}</Text>
        {detail && <Text style={text.muted}>{detail}</Text>}
      </View>
      {children}
    </View>
  );
}

/** The one loading, empty and error state used on every screen. */
export function Message({ title, detail, busy, icon, action }: { title: string; detail?: string; busy?: boolean; icon?: IconName; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.message} accessibilityLiveRegion="polite">
      {busy ? <ActivityIndicator color={color.primary} size="large" /> : <View style={styles.messageIcon}><Feather name={icon ?? "alert-circle"} size={28} color={color.gold} /></View>}
      <Text style={styles.messageTitle}>{title}</Text>
      {detail && <Text style={styles.messageDetail}>{detail}</Text>}
      {action && <Button label={action.label} onPress={action.onPress} />}
    </View>
  );
}

export const text = StyleSheet.create({
  screen: { color: color.text, fontSize: 28, lineHeight: 34, fontFamily: font.black, letterSpacing: -0.5 },
  title: { color: color.text, fontSize: 24, lineHeight: 29, fontFamily: font.black, letterSpacing: -0.3 },
  heading: { color: color.text, fontSize: 18, lineHeight: 24, fontFamily: font.bold },
  item: { color: color.text, fontSize: 15, lineHeight: 20, fontFamily: font.bold },
  body: { color: color.text, fontSize: 14, lineHeight: 21, fontFamily: font.regular },
  muted: { color: color.muted, fontSize: 13, lineHeight: 18, fontFamily: font.regular },
  warning: { color: color.warning, fontSize: 13, lineHeight: 18, fontFamily: font.medium },
  error: { color: color.danger, fontSize: 13, lineHeight: 18, fontFamily: font.medium },
  success: { color: color.success, fontSize: 13, lineHeight: 18, fontFamily: font.medium },
  eyebrow: { color: color.primary, fontSize: 11, lineHeight: 15, fontFamily: font.bold, letterSpacing: 1.8, textTransform: "uppercase" },
});

const styles = StyleSheet.create({
  button: { flexDirection: "row", gap: space.sm, minHeight: 48, paddingHorizontal: space.lg, borderRadius: radius, alignItems: "center", justifyContent: "center" },
  primary: { backgroundColor: color.primary },
  secondary: { backgroundColor: color.raised },
  quiet: { backgroundColor: "transparent" },
  danger: { backgroundColor: "rgba(248,113,113,0.1)" },
  light: { backgroundColor: "#fff" },
  dim: { opacity: 0.6 },
  buttonText: { fontSize: 15, fontFamily: font.bold },
  iconButton: { width: 48, height: 48, borderRadius: radius, alignItems: "center", justifyContent: "center", backgroundColor: color.raised },
  chip: { flexDirection: "row", gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: color.raised },
  chipOn: { backgroundColor: color.text },
  chipText: { color: color.text, fontSize: 13, fontFamily: font.medium },
  field: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, borderWidth: 1, borderColor: color.hairline, borderRadius: radius, paddingHorizontal: space.md, backgroundColor: "rgba(255,255,255,0.06)" },
  input: { flex: 1, minWidth: 0, minHeight: 46, color: color.text, fontSize: 16, fontFamily: font.regular },
  card: { padding: space.lg, gap: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline },
  section: { gap: space.md },
  glow: { position: "absolute", top: 0, left: 0, right: 0, height: 260 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.md },
  message: { alignItems: "center", justifyContent: "center", gap: space.md, padding: 32, flexGrow: 1 },
  messageIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(200,169,107,0.12)" },
  messageTitle: { color: color.text, fontSize: 18, fontFamily: font.bold, textAlign: "center" },
  messageDetail: { color: color.muted, fontSize: 14, lineHeight: 21, fontFamily: font.regular, textAlign: "center" },
});
