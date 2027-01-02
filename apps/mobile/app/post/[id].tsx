import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { CaptureMatchCandidate } from "@watchmarks/shared/capture";
import {
  isReading, isTitleSaved, MAX_PASTED_TEXT, openTitles, postProblem, postReadFrom, POST_SECTIONS, readSummary, saveSummary, titlesToSuggest,
  type PostMatch, type PostTitle, type ReviewPostRequest, type ReviewPostResponse, type SourcePost,
} from "@watchmarks/shared/posts";
import { Cover, ProviderBadge } from "../../components/Cover";
import { useLibrary } from "../../components/LibraryProvider";
import { from as source } from "../../components/Posts";
import { Button, Field, Message, Section, text } from "../../components/ui";
import { coverUrl } from "../../lib/cover";
import { errorText, readPost, reviewPost, searchTitles } from "../../lib/functions";
import { useOnline } from "../../lib/online";
import { color, radius, space } from "../../lib/theme";

type PasteKind = "caption" | "comment" | "transcript";
const PASTE: Record<PasteKind, { title: string; help: string; label: string }> = {
  caption: { title: "Paste the caption", help: "Copy the text of the post from the app it is in.", label: "Caption" },
  comment: { title: "Add titles from comments", help: "Watchmarks can't open the comments of this post. Copy the ones that name titles and paste them here.", label: "Comments" },
  transcript: { title: "Add a transcript", help: "Watchmarks did not listen to the video. Paste what is said in it, for example from the app's own transcript.", label: "Transcript" },
};
type Choice = Pick<PostMatch, "tmdbId" | "mediaType">;
const kindOf = (type: "movie" | "tv" | null | undefined) => (type === "tv" ? "Series" : type === "movie" ? "Movie" : null);

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { posts, items, hidden, offline } = useLibrary();
  const post = posts?.find((item) => item.id === id);
  // A post that was read a moment ago can arrive just after the message about it.
  const [waited, setWaited] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setWaited(true), 4000); return () => clearTimeout(timer); }, []);
  if (post && items) return <Review key={post.id} post={post} library={new Set([...items, ...hidden].map((item) => item.bookmark.id))} />;
  if (!posts || !items || !waited) return <Message busy title="Loading" />;
  if (offline) return <Message icon="wifi-off" title="This post is not on your phone yet" detail="It will show here when you're online." />;
  return <Message icon="search" title="This post is no longer here" action={{ label: "Back to the library", onPress: () => router.dismissTo("/") }} />;
}

/** The post as it was saved, and the titles it names. Leaving keeps everything, so a choice can be made later. */
function Review({ post, library }: { post: SourcePost; library: ReadonlySet<string> }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const online = useOnline();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(titlesToSuggest(post, library)));
  const offered = useRef(new Set(chosen));
  const [finding, setFinding] = useState<PostTitle | "new" | null>(null);
  const [pasting, setPasting] = useState<PasteKind | null>(null);
  const [working, setWorking] = useState<"save" | "read" | "change" | null>(null);
  const [notice, setNotice] = useState<{ words: string; failed?: boolean } | null>(null);
  const [now, setNow] = useState(Date.now);

  const reading = isReading(post, now);
  useEffect(() => {
    if (post.extraction.status !== "processing") return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [post.extraction.status]);
  // Every title is suggested once. What the person unticks stays that way when more titles come in.
  const fresh = titlesToSuggest(post, library).filter((title) => !offered.current.has(title)).join();
  useEffect(() => {
    if (!fresh) return;
    const added = fresh.split(",");
    added.forEach((title) => offered.current.add(title));
    setChosen((current) => new Set([...current, ...added]));
  }, [fresh]);

  const attempt = async <Result,>(kind: NonNullable<typeof working>, action: () => Promise<Result>): Promise<Result | null> => {
    setWorking(kind); setNotice(null);
    try { return await action(); } catch (error) {
      setNotice({ words: online ? errorText(error, "That didn't work. Nothing was lost. Please try again.") : "This needs a connection. Nothing was lost.", failed: true });
      return null;
    } finally { setWorking(null); }
  };
  const change = (request: ReviewPostRequest): Promise<ReviewPostResponse | null> => attempt(request.action === "save" ? "save" : "change", () => reviewPost(request));
  const read = async (kind?: PasteKind, words?: string) => {
    const result = await attempt("read", () => readPost({ postId: post.id, ...(kind ? { method: kind } : {}), ...(words ? { text: words } : {}) }));
    if (!result) return;
    setPasting(null);
    const summary = readSummary(result);
    if (summary) setNotice({ words: summary });
  };

  const busy = working !== null || reading;
  const open = openTitles(post, library);
  const savable = open.filter((title) => title.match);
  const selected = savable.filter((title) => chosen.has(title.id));
  const all = selected.length === savable.length;
  const removed = post.titles.filter((title) => title.status === "rejected");
  const problem = postProblem(post, now);
  const from = postReadFrom(post);
  const thumbnail = coverUrl(post.thumbnailUrl);
  const toggle = (id: string) => setChosen((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  const save = async () => {
    const result = await change({ postId: post.id, action: "save", titleIds: selected.map((title) => title.id) });
    if (result) { setChosen(new Set()); setNotice({ words: saveSummary(result) }); }
  };
  const choose = async (choice: Choice) => {
    const result = await change(finding && finding !== "new" ? { postId: post.id, action: "match", titleId: finding.id, choice } : { postId: post.id, action: "add", choice });
    if (!result) return;
    setFinding(null);
    if (result.titleId) { const added = result.titleId; offered.current.add(added); setChosen((current) => new Set([...current, added])); }
  };
  const remove = () => Alert.alert("Delete this post?", "Its caption goes too. Titles you saved from it stay in your library.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void change({ postId: post.id, action: "delete" }).then((result) => { if (result) router.dismissTo("/"); }) },
  ]);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          {thumbnail ? <Image source={{ uri: thumbnail }} style={styles.thumbnail} accessibilityIgnoresInvertColors /> : <ProviderBadge provider={post.platform} size={52} />}
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={text.muted}>{source(post)}</Text>
            <Text accessibilityRole="header" style={text.title}>{post.titles.length > 1 ? `${post.titles.length} titles in this post` : post.titles.length ? "One title in this post" : "Saved post"}</Text>
          </View>
        </View>
        {post.url && <Button icon="external-link" label="Open the original" onPress={() => void Linking.openURL(post.url!).catch(() => setNotice({ words: "The link could not be opened.", failed: true }))} />}
        <Words label="Caption" words={post.caption} />
        <Words label="Comments you added" words={post.comments} />
        <Words label="Transcript you added" words={post.transcript} />
        {from !== "" && <Text style={text.muted}>{from}</Text>}

        {reading && <View style={styles.status} accessibilityLiveRegion="polite"><ActivityIndicator color={color.primary} /><Text style={[text.body, { flex: 1 }]}>Looking for titles. You can leave this screen.</Text></View>}
        {problem && !busy && (
          <View style={styles.problem} accessibilityLiveRegion="polite">
            <Text style={text.body}>{problem}</Text>
            <Button icon="refresh-cw" label="Try again" onPress={() => void read()} />
            {!post.caption && <Button icon="clipboard" label="Paste the caption" onPress={() => setPasting("caption")} />}
          </View>
        )}

        {savable.length > 1 && (
          <View style={styles.all}>
            <Text accessibilityLiveRegion="polite" style={[text.muted, { flex: 1 }]}>{selected.length} of {savable.length} selected</Text>
            <Button kind="quiet" label={all ? "Select none" : "Select all"} onPress={() => setChosen(new Set(all ? [] : savable.map((title) => title.id)))} />
          </View>
        )}
        {POST_SECTIONS.map(({ label, methods }) => {
          const titles = post.titles.filter((title) => title.status !== "rejected" && methods.includes(title.method));
          return titles.length > 0 && (
            <Section key={label} title={label}>
              {titles.map((title) => (
                <TitleRow key={title.id} title={title} saved={isTitleSaved(title, library)} chosen={chosen.has(title.id)} disabled={busy}
                  onOpen={() => router.push(`/bookmark/${title.bookmarkId}`)} onToggle={() => toggle(title.id)} onFind={() => setFinding(title)}
                  onRemove={() => void change({ postId: post.id, action: "reject", titleId: title.id })} />
              ))}
            </Section>
          );
        })}
        {!post.titles.length && !busy && !problem && <Text style={text.muted}>No titles were found in this post. Its words are kept, and you can search for them.</Text>}
        {removed.length > 0 && (
          <Section title="Removed">
            {removed.map((title) => (
              <View key={title.id} style={styles.all}>
                <Text style={[text.muted, { flex: 1 }]} numberOfLines={1}>{title.title}</Text>
                <Button kind="quiet" label="Put back" disabled={busy} onPress={() => void change({ postId: post.id, action: "restore", titleId: title.id })} />
              </View>
            ))}
          </Section>
        )}

        <Section title="Missing something?">
          <Button icon="plus" label="Add a title" disabled={busy} onPress={() => setFinding("new")} />
          <Button icon="message-circle" label="Add titles from comments" disabled={busy} onPress={() => setPasting("comment")} />
          <Button icon="align-left" label="Add a transcript" disabled={busy} onPress={() => setPasting("transcript")} />
          {!post.caption && !problem && <Button icon="clipboard" label="Paste the caption" disabled={busy} onPress={() => setPasting("caption")} />}
          {(post.url || post.caption) && !problem && <Button icon="refresh-cw" label="Read it again" busy={working === "read" && !pasting} disabled={busy} onPress={() => void read()} />}
          <Button kind="danger" icon="trash-2" label="Delete this post" disabled={busy} onPress={remove} />
        </Section>
      </ScrollView>

      {(open.length > 0 || notice) && (
        <View style={[styles.footer, { paddingBottom: insets.bottom + space.md }]}>
          {notice && !finding && !pasting && <Text accessibilityLiveRegion="polite" style={notice.failed ? text.error : text.success}>{notice.words}</Text>}
          {open.length > 0 && (
            <View style={{ flexDirection: "row", gap: space.sm }}>
              {post.review === "open" && <Button label="Not now" disabled={busy} onPress={() => void change({ postId: post.id, action: "close" }).then((result) => { if (result) router.dismissTo("/"); })} />}
              <Button kind="primary" style={{ flex: 1 }} busy={working === "save"} disabled={busy || !selected.length} label={selected.length ? `Save ${selected.length} ${selected.length === 1 ? "title" : "titles"}` : "Choose titles to save"} onPress={() => void save()} />
            </View>
          )}
        </View>
      )}

      <FindTitle key={finding === "new" ? "new" : finding?.id ?? "none"} title={finding === "new" ? null : finding} open={finding !== null} busy={working !== null} failed={notice?.failed ? notice.words : null} onClose={() => { setFinding(null); setNotice(null); }} onChoose={(choice) => void choose(choice)} />
      <Paste key={pasting ?? "nothing"} kind={pasting} busy={working === "read"} failed={notice?.failed ? notice.words : null} readable={post.commentsReadable} onClose={() => { setPasting(null); setNotice(null); }} onRead={(kind, words) => void read(kind, words)} />
    </View>
  );
}

function Words({ label, words }: { label: string; words: string | null }) {
  const [whole, setWhole] = useState(false);
  if (!words) return null;
  const isLong = words.length > 200 || words.split("\n").length > 5;
  return (
    <Section title={label}>
      <View style={styles.words}>
        <Text selectable style={text.body} numberOfLines={whole || !isLong ? undefined : 5}>{words}</Text>
        {isLong && <Button kind="quiet" label={whole ? "Show less" : "Show all"} onPress={() => setWhole(!whole)} />}
      </View>
    </Section>
  );
}

function TitleRow({ title, saved, chosen, disabled, onOpen, onToggle, onFind, onRemove }: {
  title: PostTitle; saved: boolean; chosen: boolean; disabled: boolean; onOpen: () => void; onToggle: () => void; onFind: () => void; onRemove: () => void;
}) {
  const { match } = title;
  const name = match?.title ?? title.title;
  const active = chosen && !saved && match !== null;
  const state = saved ? "In your library" : !match ? "Not found. Tap to search for it" : title.certain ? "Matched" : "Please check this match";
  const detail = [kindOf(match?.mediaType ?? title.mediaType), match?.releaseYear ?? title.releaseYear].filter(Boolean).join(" · ");
  return (
    <View style={[styles.title, active && { borderColor: color.primary }]}>
      <Pressable accessibilityRole={saved || !match ? "button" : "checkbox"} accessibilityState={saved || !match ? { disabled } : { checked: active, disabled }} accessibilityLabel={[name, detail, state].filter(Boolean).join(", ")}
        disabled={disabled && !saved} onPress={saved ? onOpen : match ? onToggle : onFind} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
        <Cover url={match?.posterUrl} provider="imdb" width={56} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={text.item} numberOfLines={2}>{name}</Text>
          {detail !== "" && <Text style={text.muted}>{detail}</Text>}
          {title.mention !== "" && title.mention.toLowerCase() !== name.toLowerCase() && <Text style={text.muted} numberOfLines={1}>In the post: “{title.mention}”</Text>}
          <Text style={saved ? text.success : match && title.certain ? text.muted : text.warning}>{state}</Text>
        </View>
        {saved ? <Feather name="chevron-right" size={20} color={color.muted} /> : match && <View style={[styles.tick, active && styles.ticked]}>{active && <Feather name="check" size={16} color="#fff" />}</View>}
      </Pressable>
      {!saved && (
        <View style={styles.actions}>
          <Button kind="quiet" label={match ? "Wrong title?" : "Search"} disabled={disabled} onPress={onFind} />
          <Button kind="quiet" label="Remove" disabled={disabled} onPress={onRemove} />
        </View>
      )}
    </View>
  );
}

function Sheet({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={[styles.sheet, { paddingTop: insets.top + space.md }]}>
        <View style={styles.all}>
          <Text accessibilityRole="header" style={[text.title, { flex: 1 }]}>{title}</Text>
          <Button kind="quiet" label="Close" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={{ gap: space.md, paddingBottom: insets.bottom + space.xl }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Finds the title for one line of a post, or adds one that was missed. */
function FindTitle({ title, open, busy, failed, onClose, onChoose }: { title: PostTitle | null; open: boolean; busy: boolean; failed: string | null; onClose: () => void; onChoose: (choice: Choice) => void }) {
  const [query, setQuery] = useState(title && !title.match ? title.title : "");
  const [found, setFound] = useState<CaptureMatchCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const known = title ? [...(title.match ? [title.match] : []), ...title.options] : [];
  const search = async () => {
    setSearching(true); setNotice(null);
    try {
      const results = await searchTitles(query);
      setFound(results);
      if (!results.length) setNotice("No titles found. Check the spelling, or add a year such as Dune (2021).");
    } catch (error) { setNotice(errorText(error)); } finally { setSearching(false); }
  };
  return (
    <Sheet title={title ? "Which title is this?" : "Add a title"} open={open} onClose={onClose}>
      {title?.mention ? <Text style={text.muted}>The post says “{title.mention}”.</Text> : null}
      <Field icon="search" label="Movie or series name" value={query} onChangeText={setQuery} returnKeyType="search" onSubmitEditing={() => { if (query.trim()) void search(); }} />
      <Button label="Search" busy={searching} disabled={!query.trim() || searching || busy} onPress={() => void search()} />
      {(notice ?? failed) && <Text accessibilityLiveRegion="polite" style={text.warning}>{notice ?? failed}</Text>}
      {(found ?? known).map((item) => (
        <Pressable key={`${item.mediaType}-${item.tmdbId}`} accessibilityRole="button" disabled={busy} onPress={() => onChoose({ tmdbId: item.tmdbId, mediaType: item.mediaType })} style={({ pressed }) => [styles.title, styles.row, (pressed || busy) && { opacity: 0.6 }]}>
          <Cover url={item.posterUrl} provider="imdb" width={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={text.item} numberOfLines={2}>{item.title}</Text>
            <Text style={text.muted}>{[kindOf(item.mediaType), item.releaseYear].filter(Boolean).join(" · ")}</Text>
          </View>
        </Pressable>
      ))}
    </Sheet>
  );
}

function Paste({ kind, busy, failed, readable, onClose, onRead }: { kind: PasteKind | null; busy: boolean; failed: string | null; readable: boolean; onClose: () => void; onRead: (kind: PasteKind, words?: string) => void }) {
  const [words, setWords] = useState("");
  const paste = PASTE[kind ?? "caption"];
  const official = kind === "comment" && readable;
  return (
    <Sheet title={paste.title} open={kind !== null} onClose={onClose}>
      <Text style={text.muted}>{official ? "Read the top comments from YouTube, or paste the ones you want." : paste.help}</Text>
      {official && <Button label="Read the top comments" disabled={busy} onPress={() => onRead("comment")} />}
      <Field label={paste.label} value={words} onChangeText={setWords} multiline maxLength={MAX_PASTED_TEXT} style={{ minHeight: 180, maxHeight: 320, paddingTop: 12, textAlignVertical: "top" }} />
      {failed && <Text accessibilityLiveRegion="polite" style={text.error}>{failed}</Text>}
      <Button kind="primary" label="Find titles" busy={busy} disabled={!words.trim() || busy} onPress={() => { if (kind) onRead(kind, words.trim()); }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: 48 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  thumbnail: { width: 64, height: 84, borderRadius: radius, backgroundColor: color.raised },
  words: { padding: space.md, borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline },
  status: { flexDirection: "row", alignItems: "center", gap: space.md },
  problem: { gap: space.md, padding: space.md, borderRadius: 12, borderWidth: 1, borderColor: "rgba(200,169,107,0.3)", backgroundColor: "rgba(200,169,107,0.1)" },
  all: { flexDirection: "row", alignItems: "center" },
  title: { borderRadius: 12, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
  actions: { flexDirection: "row", marginTop: -space.sm },
  tick: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: color.muted },
  ticked: { backgroundColor: color.primary, borderColor: color.primary },
  footer: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.md, backgroundColor: color.background, borderTopWidth: 1, borderTopColor: color.hairline },
  sheet: { flex: 1, paddingHorizontal: space.lg, gap: space.md, backgroundColor: color.background },
});
