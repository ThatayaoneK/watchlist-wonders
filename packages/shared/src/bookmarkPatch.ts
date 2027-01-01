import type { Bookmark } from "./database";

/** Fields a person may edit. Everything about the source and the match belongs to the server. */
const EDITABLE = new Set<string>([
  "title", "status", "tags", "mood_tags", "notes", "last_shown_at", "shown_count", "user_rating", "user_review",
  "watched_at", "is_vaulted", "priority", "queue_status", "progress_percent", "collection_ids",
]);

const V2_PATHS: Record<string, string> = {
  title: "media.title", status: "library.state", tags: "library.tags", mood_tags: "library.moodTags",
  notes: "library.notes", last_shown_at: "library.lastShownAt", shown_count: "library.shownCount",
  user_rating: "library.rating", user_review: "library.review", watched_at: "library.watchedAt",
  is_vaulted: "visibility.isVaulted", priority: "library.priority", queue_status: "library.queueState",
  progress_percent: "library.progressPercent", collection_ids: "library.collectionIds",
  type: "media.type", release_year: "media.releaseYear",
};

const V2_METADATA_PATHS: Record<string, string> = {
  episodes_watched: "library.episodesWatched", total_episodes: "library.totalEpisodes",
  trailer_url: "library.trailerUrl", youtube_trailer_url: "library.trailerUrl", watched_with: "library.watchedWith",
};

const LEGACY_METADATA = new Set([...Object.keys(V2_METADATA_PATHS), "lifecycle_state", "lifecycle_updated_at"]);

export function toLibraryState(status: Bookmark["status"] | undefined): "saved" | "watching" | "watched" | "dropped" {
  if (status === "watching") return "watching";
  if (status === "done") return "watched";
  if (status === "dropped") return "dropped";
  return "saved";
}

function toDate(value: unknown): Date | null {
  const date = new Date(typeof value === "string" ? value : Number.NaN);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Turns an edit into Firestore field updates for whichever schema the stored item uses. */
export function buildBookmarkPatch(stored: Record<string, unknown>, updates: Partial<Bookmark>, now = new Date()): Record<string, unknown> {
  const isV2 = stored.schemaVersion === 2;
  const resolution = stored.resolution as { status?: unknown } | undefined;
  // A confirmed title owns its type and year; they are corrected by choosing another title.
  const canEditMedia = isV2 && resolution?.status !== "matched";
  const patch: Record<string, unknown> = isV2 ? { updatedAt: now } : { updated_at: now.toISOString() };
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || !(EDITABLE.has(key) || (canEditMedia && (key === "type" || key === "release_year")))) continue;
    if (!isV2) patch[key] = value;
    else if (key === "status") {
      patch[V2_PATHS[key]] = toLibraryState(value as Bookmark["status"]);
      // New items have no "scheduled" state. Having a time is what makes them scheduled.
      if (value !== "scheduled") patch["library.scheduledAt"] = null;
      else if (toDate(updates.scheduled_at)) patch["library.scheduledAt"] = toDate(updates.scheduled_at);
    }
    else if (key === "type") patch[V2_PATHS[key]] = value === "doc" ? "documentary" : value ?? "other";
    else if (key === "watched_at" || key === "last_shown_at") patch[V2_PATHS[key]] = toDate(value);
    else patch[V2_PATHS[key]] = value;
  }
  const metadata = updates.metadata;
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    for (const [key, value] of Object.entries(metadata)) {
      if (value === undefined || !LEGACY_METADATA.has(key)) continue;
      if (!isV2) patch[`metadata.${key}`] = value;
      else if (V2_METADATA_PATHS[key]) patch[V2_METADATA_PATHS[key]] = value;
    }
  }
  return patch;
}
