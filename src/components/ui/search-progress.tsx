/** Shows how far the work is, or keeps moving while that is not known. */
export function SearchProgress({ part }: { part?: number }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
      {part
        ? <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${Math.min(part, 1) * 100}%` }} />
        : <div className="h-full w-2/5 animate-searching rounded-full bg-primary motion-reduce:w-full motion-reduce:animate-pulse" />}
    </div>
  );
}
