import { Image, StyleSheet, Text, View } from "react-native";
import { auth } from "../lib/firebase";
import { useName } from "../lib/name";
import { usePicture } from "../lib/picture";
import { color, font } from "../lib/theme";

export function ProfilePicture({ size }: { size: number }) {
  const picture = usePicture();
  const name = useName();
  const round = { width: size, height: size, borderRadius: size / 2 };
  return picture
    ? <Image source={{ uri: picture }} style={round} accessibilityLabel="Your profile picture" />
    : <View style={[styles.letter, round]}><Text style={[styles.initial, { fontSize: size * 0.42 }]}>{(name ?? auth.currentUser?.email ?? "W").slice(0, 1).toUpperCase()}</Text></View>;
}

const styles = StyleSheet.create({
  letter: { alignItems: "center", justifyContent: "center", backgroundColor: color.primary },
  initial: { color: "#fff", fontFamily: font.black },
});
