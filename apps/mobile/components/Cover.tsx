import { useState, type ReactNode } from "react";
import { Image, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import FontAwesome6 from "@expo/vector-icons/FontAwesome6";
import { LinearGradient } from "expo-linear-gradient";
import type { Bookmark } from "@watchmarks/shared/database";
import { coverUrl } from "../lib/cover";
import { radius } from "../lib/theme";

type Provider = Bookmark["provider"];

/** Each site's colours, dark enough for a white mark on top. */
const TINT: Record<Provider, readonly [string, string, string]> = {
  instagram: ["#6a2fb5", "#b8246b", "#c9621f"], facebook: ["#1b62c4", "#143f80", "#0e2750"], tiktok: ["#0f6f73", "#1c1c24", "#8a1839"],
  youtube: ["#b3121a", "#6d0f14", "#2b0b0d"], reddit: ["#c4440c", "#7a2c0c", "#33150a"], x: ["#4a4a50", "#29292d", "#151517"],
  imdb: ["#a5820f", "#5f4b0c", "#292108"], netflix: ["#8f0a11", "#4a080c", "#1c0607"], letterboxd: ["#0a7a3a", "#1c4a5c", "#8a4a12"],
  rottentomatoes: ["#b82a14", "#6b1d10", "#2c0f0a"], generic: ["#3c4656", "#262c37", "#17191e"],
};
/** Older items can hold a site name this list does not have, such as "unknown". */
export const tint = (provider: string) => TINT[provider as Provider] ?? TINT.generic;
const BRAND: Partial<Record<Provider, "instagram" | "facebook-f" | "tiktok" | "youtube" | "reddit-alien" | "x-twitter" | "imdb" | "letterboxd">> = {
  instagram: "instagram", facebook: "facebook-f", tiktok: "tiktok", youtube: "youtube", reddit: "reddit-alien", x: "x-twitter", imdb: "imdb", letterboxd: "letterboxd",
};

export function ProviderIcon({ provider, size, color = "#fff" }: { provider: Provider; size: number; color?: string }) {
  const brand = BRAND[provider];
  return brand ? <FontAwesome6 name={brand} size={size} color={color} /> : <Feather name={provider in TINT && provider !== "generic" ? "film" : "link"} size={size} color={color} />;
}

export function ProviderBadge({ provider, size = 22 }: { provider: Provider; size?: number }) {
  return <View style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint(provider)[0] }]}><ProviderIcon provider={provider} size={size * (provider === "imdb" ? 0.66 : 0.52)} /></View>;
}

/** An item's picture. The site's own tile is behind it, so a missing, slow or expired picture never leaves an empty box. */
export function Cover({ url, provider, width, style, children }: { url?: string | null; provider: Provider; width: DimensionValue; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const [broken, setBroken] = useState<string | null>(null);
  const picture = coverUrl(url);
  return (
    <View style={[styles.cover, { width }, style]}>
      <LinearGradient colors={tint(provider)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.tile}>
        <ProviderIcon provider={provider} size={typeof width === "number" ? Math.min(width * 0.36, 44) : 40} color="rgba(255,255,255,0.9)" />
      </LinearGradient>
      {picture && picture !== broken && <Image source={{ uri: picture }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setBroken(picture)} accessibilityIgnoresInvertColors />}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { aspectRatio: 2 / 3, borderRadius: radius, overflow: "hidden" },
  tile: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  badge: { alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(0,0,0,0.35)" },
});
