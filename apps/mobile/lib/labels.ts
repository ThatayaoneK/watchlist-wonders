import type { Bookmark } from "@watchmarks/shared/database";

export const STATUS_LABELS: Record<Bookmark["status"], string> = { backlog: "Saved", scheduled: "Scheduled", watching: "Watching", done: "Watched", dropped: "Dropped" };
export const TYPE_LABELS: Record<Bookmark["type"], string> = { movie: "Movie", series: "Series", episode: "Episode", video: "Video", doc: "Documentary", other: "Link" };
export const PROVIDER_LABELS: Record<Bookmark["provider"], string> = {
  youtube: "YouTube", imdb: "IMDb", netflix: "Netflix", instagram: "Instagram", facebook: "Facebook", x: "X", letterboxd: "Letterboxd",
  tiktok: "TikTok", reddit: "Reddit", rottentomatoes: "Rotten Tomatoes", generic: "Website",
};
