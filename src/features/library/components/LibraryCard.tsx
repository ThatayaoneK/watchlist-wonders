import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { Check, Film } from "lucide-react";
import type { Bookmark } from "@/types/database";
import { episodeProgress } from "@watchmarks/shared/episodes";
import { useSelection } from "../selection";

const HOLD_MS = 450;
const MOVED_PX = 10;

/** A poster that opens its page. Holding it, or the circle that appears on hover, starts choosing several. */
export function LibraryCard({ bookmark }: { bookmark: Bookmark }) {
  const { ids, start, toggle } = useSelection();
  const progress = episodeProgress(bookmark);
  const choosing = ids !== null;
  const chosen = ids?.has(bookmark.id) ?? false;
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const held = useRef(false);
  const release = () => { if (hold.current) window.clearTimeout(hold.current.timer); hold.current = null; };
  useEffect(() => release, []);

  const onPointerDown = (event: PointerEvent) => {
    held.current = false;
    if (choosing || event.button !== 0) return;
    release();
    hold.current = { x: event.clientX, y: event.clientY, timer: window.setTimeout(() => { held.current = true; start(bookmark.id); }, HOLD_MS) };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > MOVED_PX) release();
  };
  const onClick = (event: MouseEvent) => {
    release();
    // Letting go after a hold is also a click, and must neither open the page nor undo the choice.
    if (held.current) { held.current = false; event.preventDefault(); return; }
    if (choosing) { event.preventDefault(); toggle(bookmark.id); }
  };
  const onKeyDown = (event: KeyboardEvent) => { if (choosing && event.key === " ") { event.preventDefault(); toggle(bookmark.id); } };

  return (
    <div className="group relative w-36 shrink-0 sm:w-44">
      <Link
        to={`/b/${bookmark.id}`}
        draggable={false}
        className="block select-none rounded-md outline-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        {...(choosing ? { role: "checkbox", "aria-checked": chosen, "aria-label": bookmark.title } : { "aria-label": `Open ${bookmark.title}` })}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(event) => { if (held.current) event.preventDefault(); else release(); }}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-white/[0.06]">
          {bookmark.poster_url ? (
            <img
              src={bookmark.poster_url}
              alt={`${bookmark.title} poster`}
              loading="lazy"
              draggable={false}
              className={`h-full w-full object-cover transition-transform [transition-duration:var(--wm-duration-mid)] motion-safe:group-hover:scale-[1.03] ${choosing ? "opacity-60" : ""}`}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-white/30" aria-hidden="true">
              <Film className="h-9 w-9" />
            </div>
          )}
          {progress && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-black/60"><span className="block h-full bg-primary" style={{ width: `${(progress.watched / progress.total) * 100}%` }} /></span>}
          {chosen && <span aria-hidden="true" className="absolute inset-0 rounded-md border-4 border-primary" />}
          {choosing && <span aria-hidden="true" className={`absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 ${chosen ? "border-primary bg-primary" : "border-white bg-black/40"}`}>{chosen && <Check className="h-4 w-4 text-white" />}</span>}
        </div>
        <span className="mt-2 block truncate text-sm font-medium text-white">{bookmark.title}</span>
        <span className={`block truncate text-xs text-white/45 ${progress ? "" : "capitalize"}`}>{progress ? `Episode ${progress.watched} of ${progress.total}` : bookmark.type}</span>
      </Link>
      {!choosing && (
        <button
          type="button"
          onClick={() => start(bookmark.id)}
          aria-label={`Select ${bookmark.title}`}
          className="absolute left-2 top-2 hidden h-7 w-7 rounded-full border-2 border-white bg-black/50 opacity-0 outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-primary group-hover:opacity-100 [@media(hover:hover)]:block"
        />
      )}
    </div>
  );
}
