import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { reminderPresets } from "@watchmarks/shared/reminders";
import { useLibrary } from "../../components/LibraryProvider";
import { useReminders } from "../../components/ReminderProvider";
import { ReminderPicker } from "../../components/ReminderPicker";
import { Button, Message, text } from "../../components/ui";
import { useUsualTime } from "../../lib/choices";
import { shortTitle } from "../../lib/cover";
import { space } from "../../lib/theme";

export default function RemindScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { items } = useLibrary();
  const { set, remove, forBookmark } = useReminders();
  const [usual] = useUsualTime();
  const [picked, setAt] = useState<Date | null | undefined>();
  const at = picked === undefined ? reminderPresets(new Date(), usual)[0].at : picked;
  const bookmark = items?.find((entry) => entry.bookmark.id === id)?.bookmark;
  if (!items) return <Message busy title="Loading" />;
  if (!bookmark) return <Message icon="search" title="This item is not in your library" />;
  const done = () => {
    // It shows at once and is sent when there is a connection.
    if (at) void set(id, at).catch(() => undefined);
    else if (forBookmark(id)) void remove(id).catch(() => undefined);
    router.back();
  };
  return (
    <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.xl }}>
      <Text accessibilityRole="header" style={text.title}>When do you want to watch {shortTitle(bookmark.title)}?</Text>
      <ReminderPicker value={at} onChange={setAt} />
      <Button kind="primary" icon="bell" label={at ? "Set the reminder" : "Done"} onPress={done} />
    </ScrollView>
  );
}
