import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { FolderOpen, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { BookmarkCollection } from "@/types/database";
import { COLLECTION_NAME_MAX } from "@watchmarks/shared/library";
import { useAllLibraryBookmarks } from "../useLibraryBookmarks";
import { useCollectionActions, useCollections } from "../useCollections";

export default function CollectionsPage() {
  const collections = useCollections();
  const library = useAllLibraryBookmarks(true);
  const { create, rename, remove } = useCollectionActions();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<BookmarkCollection | null>(null);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const bookmark of library.bookmarks) for (const id of bookmark.collection_ids ?? []) result.set(id, (result.get(id) ?? 0) + 1);
    return result;
  }, [library.bookmarks]);

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-5 pb-24 pt-28 text-white">
      <h1 className="text-3xl font-bold sm:text-4xl">Collections</h1>
      <p className="mt-2 text-white/55">Group what you save. An item can be in more than one collection.</p>
      <form
        className="mt-7 flex gap-2"
        onSubmit={(event) => { event.preventDefault(); if (name.trim()) create.mutate(name, { onSuccess: () => setName("") }); }}
      >
        <Input value={name} maxLength={COLLECTION_NAME_MAX} onChange={(event) => setName(event.target.value)} placeholder="New collection" aria-label="New collection name" className="h-11" />
        <Button type="submit" className="h-11" disabled={!name.trim() || create.isPending}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Plus className="mr-1 h-4 w-4" />Create</>}
        </Button>
      </form>

      <section className="mt-8" aria-label="Your collections">
        {collections.isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin text-white/45" aria-label="Loading collections" />
        ) : collections.isError ? (
          <div role="alert"><p>Could not load your collections.</p><Button variant="outline" className="mt-3" onClick={() => void collections.refetch()}>Try again</Button></div>
        ) : collections.data?.length ? (
          <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]">
            {collections.data.map((item) => (
              <li key={item.id} className="flex min-h-16 items-center gap-2 px-4 py-2">
                {editing?.id === item.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(event) => { event.preventDefault(); rename.mutate(editing, { onSuccess: () => setEditing(null) }); }}
                  >
                    <Input autoFocus value={editing.name} maxLength={COLLECTION_NAME_MAX} aria-label={`New name for ${item.name}`} onChange={(event) => setEditing({ id: item.id, name: event.target.value })} />
                    <Button type="submit" size="sm" className="h-10" disabled={!editing.name.trim() || rename.isPending}>Save</Button>
                    <Button type="button" size="sm" variant="ghost" className="h-10" onClick={() => setEditing(null)}>Cancel</Button>
                  </form>
                ) : (
                  <>
                    <Link to={`/search?collection=${encodeURIComponent(item.id)}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary">
                      <FolderOpen className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate font-medium">{item.name}</span>
                      <span className="ml-auto text-sm text-white/45">{library.isComplete ? counts.get(item.id) ?? 0 : "…"}</span>
                    </Link>
                    <Button variant="ghost" size="icon" className="h-11 w-11" aria-label={`Rename ${item.name}`} onClick={() => setEditing({ id: item.id, name: item.name })}><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" className="h-11 w-11" aria-label={`Delete ${item.name}`} onClick={() => setDeleting(item)}><Trash2 className="h-4 w-4" /></Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-white/10 bg-white/[0.03] p-8 text-center text-white/55">No collections yet. Create one above, then add items from their page or while saving.</p>
        )}
        <Link to="/search?collection=none" className="mt-5 inline-block text-sm text-primary hover:underline">See items that are in no collection</Link>
      </section>

      <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>Only the collection is deleted. Everything in it stays in your library.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (deleting) remove.mutate(deleting.id); setDeleting(null); }}>Delete collection</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
