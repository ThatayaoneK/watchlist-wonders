import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, FolderPlus, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { bookmarkService } from "@/services/bookmarks";
import type { Bookmark } from "@/types/database";
import { COLLECTION_NAME_MAX, withCollection } from "@watchmarks/shared/library";
import { SelectionContext, useSelection, type Selection } from "../selection";
import { useCollectionActions, useCollections } from "../useCollections";

interface Change { done: string; run: (bookmark: Bookmark) => Promise<unknown> | undefined }

/** Lets the posters inside be chosen, and shows a bar that acts on the chosen ones. */
export function Selectable({ bookmarks, children }: { bookmarks: Bookmark[]; children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  const value = useMemo<Selection>(() => ({
    ids,
    start: (id) => setIds(new Set(id ? [id] : [])),
    toggle: (id) => setIds((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; }),
    add: (more) => setIds((old) => new Set([...(old ?? []), ...more])),
    stop: () => setIds(null),
  }), [ids]);
  return <SelectionContext.Provider value={value}>{children}{ids && <Bar chosen={bookmarks.filter((item) => ids.has(item.id))} onStop={value.stop} />}</SelectionContext.Provider>;
}

export function SelectButton({ all }: { all?: string[] }) {
  const { ids, start, add } = useSelection();
  if (ids) return all ? <Button variant="outline" onClick={() => add(all)}>Select all</Button> : null;
  return <Button variant="outline" onClick={() => start()}><CheckCircle2 className="mr-2 h-4 w-4" />Select</Button>;
}

function Bar({ chosen, onStop }: { chosen: Bookmark[]; onStop: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [asking, setAsking] = useState<"delete" | "collection" | null>(null);
  const count = chosen.length;
  const many = count === 1 ? "1 item" : `${count} items`;
  const allWatched = count > 0 && chosen.every((item) => item.status === "done");

  const change = useMutation({
    mutationFn: async ({ run }: Change) => {
      const results = await Promise.allSettled(chosen.map(async (item) => run(item)));
      return results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    },
    onSuccess: (failed, { done }) => {
      if (failed.length) toast({ title: failed.length === 1 ? "1 item was not changed" : `${failed.length} items were not changed`, description: getSafeErrorMessage(failed[0].reason, "Please try again."), variant: "destructive" });
      else toast({ title: done });
      onStop();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["bookmarks"] }),
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !asking) onStop(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asking, onStop]);

  const act = "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-full px-3 text-xs font-medium outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40 sm:flex-row sm:gap-2 sm:px-4 sm:text-sm";
  const off = !count || change.isPending;
  return (
    <>
      <div role="toolbar" aria-label="Selected items" className="fixed inset-x-0 bottom-5 z-50 mx-auto flex w-max max-w-[calc(100vw-1.5rem)] items-center gap-1 rounded-full border border-primary/60 bg-[#232326] p-1.5 text-white shadow-2xl">
        <button type="button" onClick={onStop} aria-label="Stop selecting" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-primary"><X className="h-5 w-5" /></button>
        <span aria-live="polite" className="flex min-w-10 items-center justify-center px-2 font-bold">{change.isPending ? <Loader2 className="h-5 w-5 animate-spin" aria-label="Saving" /> : <>{count}<span className="sr-only"> selected</span></>}</span>
        <button type="button" disabled={off} className={act} onClick={() => change.mutate(allWatched
          ? { done: `${many} marked as not watched`, run: (item) => bookmarkService.updateStatus(item.id, "backlog") }
          : { done: `${many} marked as watched`, run: (item) => item.status === "done" ? undefined : bookmarkService.updateStatus(item.id, "done") })}>
          {allWatched ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}{allWatched ? "Not watched" : "Watched"}
        </button>
        <button type="button" disabled={off} className={act} onClick={() => setAsking("collection")}><FolderPlus className="h-4 w-4" />Collection</button>
        <button type="button" disabled={off} className={`${act} text-red-400`} onClick={() => setAsking("delete")}><Trash2 className="h-4 w-4" />Delete</button>
      </div>

      <AlertDialog open={asking === "delete"} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {many}?</AlertDialogTitle>
            <AlertDialogDescription>{count === 1 ? `"${chosen[0].title}"` : "They"} will be removed from your library. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => change.mutate({ done: `${many} deleted`, run: (item) => bookmarkService.deleteBookmark(item.id) })}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={asking === "collection"} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add {many} to</DialogTitle><DialogDescription>Choose a collection or make a new one.</DialogDescription></DialogHeader>
          <CollectionChoice onChoose={({ id, name }) => {
            setAsking(null);
            change.mutate({ done: `Added to ${name}`, run: (item) => { const next = withCollection(item, id); return next ? bookmarkService.updateBookmark(item.id, { collection_ids: next }) : undefined; } });
          }} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function CollectionChoice({ onChoose }: { onChoose: (collection: { id: string; name: string }) => void }) {
  const collections = useCollections();
  const { create } = useCollectionActions();
  const [name, setName] = useState("");
  return (
    <>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); create.mutate(name, { onSuccess: onChoose }); }}>
        <Input aria-label="New collection name" placeholder="New collection name" value={name} maxLength={COLLECTION_NAME_MAX} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" disabled={!name.trim() || create.isPending}>Create</Button>
      </form>
      <ul className="max-h-[50vh] overflow-y-auto">
        {(collections.data ?? []).map((item) => (
          <li key={item.id}><button type="button" onClick={() => onChoose(item)} className="flex min-h-12 w-full items-center rounded-md px-3 text-left outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-primary">{item.name}</button></li>
        ))}
      </ul>
    </>
  );
}
