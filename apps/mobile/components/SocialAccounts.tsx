import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, StyleSheet, Text, View } from "react-native";
import type { SocialConnectionStatus, SocialLinkCodeResponse, SocialPlatform, SocialStatusResponse } from "@watchmarks/shared/capture";
import { createSocialLinkCode, disconnectSocialAccount, errorText, getSocialStatus } from "../lib/functions";
import { color, font, space } from "../lib/theme";
import { Button, Card, Section, text } from "./ui";

const NAMES: Record<SocialPlatform, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" };

/** Connects the person's own social account by a one-time message. Hidden until a Watchmarks account exists there. */
export function SocialAccounts() {
  const [status, setStatus] = useState<SocialStatusResponse | null>(null);
  const [code, setCode] = useState<(SocialLinkCodeResponse & { platform: SocialPlatform }) | null>(null);
  const [busy, setBusy] = useState<SocialPlatform | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => { getSocialStatus().then(setStatus, () => undefined); }, []);
  useEffect(() => {
    load();
    // The person comes back from the other app after sending the code.
    const listener = AppState.addEventListener("change", (state) => { if (state === "active") load(); });
    return () => listener.remove();
  }, [load]);
  useEffect(() => {
    if (!code) return;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [code, load]);
  useEffect(() => {
    if (!code) return;
    const linked = status?.connections.some((item) => item.platform === code.platform && item.linked);
    if (linked || Date.now() > Date.parse(code.expiresAt)) setCode(null);
  }, [code, status]);

  const act = async (platform: SocialPlatform, work: () => Promise<void>) => {
    setBusy(platform); setProblem(null);
    try { await work(); } catch (error) { setProblem(errorText(error)); } finally { setBusy(null); }
  };
  const available = status?.connections.filter((item) => item.available) ?? [];
  if (!status || !available.length) return null;

  const row = (item: SocialConnectionStatus) => {
    const account = item.accountUsername ? `@${item.accountUsername}` : "the Watchmarks account";
    const waiting = code?.platform === item.platform && !item.linked ? code : null;
    return (
      <View key={item.platform} style={styles.platform}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={text.item}>{NAMES[item.platform]}</Text>
            <Text style={text.muted}>{item.linked ? `Connected${item.linkedUsername ? ` as @${item.linkedUsername}` : ""}` : "Not connected"}</Text>
          </View>
          {item.linked
            ? <Button label="Disconnect" busy={busy === item.platform} onPress={() => void act(item.platform, async () => { await disconnectSocialAccount(item.platform); setStatus(await getSocialStatus()); })} />
            : <Button label={waiting ? "New code" : "Connect"} kind={waiting ? "secondary" : "primary"} busy={busy === item.platform} onPress={() => void act(item.platform, async () => setCode({ ...await createSocialLinkCode(item.platform), platform: item.platform }))} />}
        </View>
        {waiting && (
          <View accessibilityLiveRegion="polite" style={styles.code}>
            <Text style={text.body}>Send this message to {account} within 15 minutes. Press and hold it to copy.</Text>
            <Text selectable style={styles.message}>{waiting.message}</Text>
            {waiting.chatUrl && <Button kind="primary" icon="external-link" label={`Open ${NAMES[item.platform]}`} onPress={() => void Linking.openURL(waiting.chatUrl!).catch(() => setProblem(`${NAMES[item.platform]} could not be opened.`))} />}
          </View>
        )}
        {item.linked && (
          <Text style={text.muted}>
            Send {account} a post, a link or a screenshot.
            {item.platform !== "tiktok" && ` You can also mention it in a comment, or comment ${status.commands.join(" or ")} on one of its posts.`}
          </Text>
        )}
      </View>
    );
  };

  return (
    <Section title="Save from your socials">
      <Card>
        <Text style={text.muted}>Send a post to the Watchmarks account and it lands in your library. We never ask for your password.</Text>
        {available.map(row)}
        {problem && <Text accessibilityLiveRegion="polite" style={text.warning}>{problem}</Text>}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  platform: { gap: space.md },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48 },
  code: { gap: space.sm, padding: space.md, borderRadius: 8, backgroundColor: color.raised },
  message: { color: color.text, fontSize: 20, lineHeight: 28, fontFamily: font.bold, letterSpacing: 1 },
});
