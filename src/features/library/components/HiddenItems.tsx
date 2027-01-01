import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EyeOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FEATURES } from "@/config/features";
import { useToast } from "@/hooks/use-toast";
import { bookmarkService } from "@/services/bookmarks";
import type { Bookmark } from "@/types/database";

/** Items in the vault can't be seen anywhere while the vault is switched off, so this is the way back. */
export function HiddenItems({ bookmarks }: { bookmarks: Bookmark[] }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const hidden = bookmarks.filter((item) => item.is_vaulted);
  const show = useMutation({
    mutationFn: () => Promise.all(hidden.map((item) => bookmarkService.updateBookmark(item.id, { is_vaulted: false }))),
    onSuccess: () => toast({ title: hidden.length === 1 ? "The hidden item is back in your library" : "The hidden items are back in your library" }),
    onError: () => toast({ title: "Couldn't bring everything back", description: "Please try again.", variant: "destructive" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["bookmarks"] }),
  });
  if (FEATURES.vault || !hidden.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-white/10 bg-white/[0.04] p-4">
      <EyeOff className="h-5 w-5 shrink-0 text-white/60" aria-hidden="true" />
      <p className="min-w-[12rem] flex-1 text-sm text-white/80">{hidden.length === 1 ? "1 item is" : `${hidden.length} items are`} hidden in the vault, which is switched off now.</p>
      <Button variant="outline" onClick={() => show.mutate()} disabled={show.isPending}>{show.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Show in my library</Button>
    </div>
  );
}
