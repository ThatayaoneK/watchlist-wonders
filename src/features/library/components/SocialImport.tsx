import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Loader2, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { importSavedItems, type ImportResult } from "@/services/importService";
import { queryKeys } from "@/lib/queryKeys";
import { parseSavedExport, type SavedExportItem } from "@watchmarks/shared/savedExport";

const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Imports the saved-items files from a person's own Instagram or Facebook data download. */
export function SocialImport() {
  const input = useRef<HTMLInputElement>(null);
  const client = useQueryClient();
  const [items, setItems] = useState<SavedExportItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const collections = new Set(items.flatMap((item) => item.collection ?? []));

  const read = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null); setResult(null);
    try {
      const found: SavedExportItem[] = [];
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) throw new Error("too large");
        found.push(...parseSavedExport(await file.text()));
      }
      const unique = [...new Map([...found].sort((a, b) => Number(Boolean(a.collection)) - Number(Boolean(b.collection))).map((item) => [item.url, item])).values()];
      setItems(unique);
      if (!unique.length) setError("No saved posts were found. Choose saved_posts or saved_collections from the unzipped download.");
    } catch {
      setItems([]);
      setError("That file could not be read. Unzip the download first, then choose the saved posts file.");
    } finally {
      if (input.current) input.current.value = "";
    }
  };
  const start = async () => {
    setProgress(0);
    const outcome = await importSavedItems(items, setProgress);
    setProgress(null); setItems([]); setResult(outcome);
    await Promise.all([queryKeys.bookmarks.all, queryKeys.collections, queryKeys.captures].map((queryKey) => client.invalidateQueries({ queryKey })));
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">How to get your saved posts</p>
        <ol className="list-inside list-decimal space-y-1.5">
          <li>In Instagram or Facebook, open Accounts Center, then Your information and permissions.</li>
          <li>Choose the option to export or download your information, pick Saved, and choose JSON.</li>
          <li>When it is ready, download and unzip it.</li>
          <li>Choose the saved posts and saved collections files below.</li>
        </ol>
        <p>Your file is read on this device. Only the links, titles and collection names are sent to Watchmarks. Importing again never makes duplicates.</p>
      </div>
      <input ref={input} type="file" multiple accept=".json,.html,application/json,text/html" className="sr-only" aria-label="Saved posts file" onChange={(event) => void read(event.target.files)} />
      {error && <p role="alert" className="flex gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
      {progress !== null ? (
        <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Sending {progress} of {items.length}. Keep this page open.</p>
      ) : result ? (
        <div role="status" className="rounded-xl border border-border bg-card p-6 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" />
          <p className="mt-3 font-semibold">{result.imported} {result.imported === 1 ? "item" : "items"} sent to your library</p>
          <p className="mt-1 text-sm text-muted-foreground">Titles are looked up in the background.{result.failed > 0 && ` ${result.failed} could not be sent. Import the same file again to retry them.`}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button asChild><Link to="/captures">See progress</Link></Button>
            <Button variant="outline" onClick={() => input.current?.click()}>Import another file</Button>
          </div>
        </div>
      ) : items.length ? (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="font-semibold">{items.length} saved {items.length === 1 ? "post" : "posts"} found{collections.size > 0 && ` in ${collections.size} ${collections.size === 1 ? "collection" : "collections"}`}</p>
          <ul className="my-3 max-h-60 space-y-1 overflow-y-auto text-sm text-muted-foreground">
            {items.slice(0, 50).map((item) => <li key={item.url} className="truncate">{item.collection ? `${item.collection}: ` : ""}{item.url}</li>)}
          </ul>
          <Button onClick={() => void start()}>Import {items.length}</Button>
          <Button variant="ghost" onClick={() => setItems([])}>Cancel</Button>
        </div>
      ) : (
        <Button className="h-12 w-full" onClick={() => input.current?.click()}><Upload className="mr-2 h-4 w-4" />Choose files</Button>
      )}
    </div>
  );
}
