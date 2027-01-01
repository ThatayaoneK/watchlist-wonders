import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Play } from "lucide-react";
import { trailerLinks, type TmdbMediaType } from "@watchmarks/shared/watch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchTrailerEmbedUrlViaProxy } from "@/services/tmdbProxy";

/** Plays the trailer on the page. It stays away when there is none. */
export function TrailerButton({ tmdbId, mediaType, title }: { tmdbId: number | string; mediaType: TmdbMediaType; title: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ["trailer", mediaType, tmdbId],
    queryFn: () => fetchTrailerEmbedUrlViaProxy(tmdbId, mediaType),
    staleTime: 24 * 60 * 60 * 1000,
  });
  const links = trailerLinks(data);
  if (!links) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex h-10 shrink-0 items-center gap-2 rounded-full border-2 border-white/40 px-4 text-sm font-medium text-white outline-none transition-colors hover:border-white focus-visible:ring-2 focus-visible:ring-primary">
        <Play className="h-4 w-4" />Trailer
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>{title} trailer</DialogTitle></DialogHeader>
          <div className="aspect-video overflow-hidden rounded-md bg-black">
            <iframe src={links.embed} title={`${title} trailer`} className="h-full w-full" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          </div>
          <a href={links.watch} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-white/70 hover:text-white hover:underline"><ExternalLink className="h-3.5 w-3.5" />Open on YouTube</a>
        </DialogContent>
      </Dialog>
    </>
  );
}
