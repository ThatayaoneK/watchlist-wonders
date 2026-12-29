import { useState } from "react";
import { Check, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { COLLECTION_NAME_MAX } from "@watchmarks/shared/library";
import { useCollectionActions, useCollections } from "../useCollections";

/** Puts an item in any number of collections, and can create one on the spot. */
export function CollectionPicker({ value, onChange, disabled }: { value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const collections = useCollections();
  const { create } = useCollectionActions();
  const [name, setName] = useState("");
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((item) => item !== id) : [...value, id]);
  const add = () => {
    if (!name.trim()) return;
    create.mutate(name, { onSuccess: (created) => { setName(""); onChange([...value, created.id]); } });
  };

  return (
    <div className="space-y-3">
      {collections.isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading collections" />
      ) : collections.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load your collections. <button type="button" className="underline" onClick={() => void collections.refetch()}>Try again</button>
        </p>
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Collections">
          {collections.data?.map((item) => {
            const selected = value.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                role="checkbox"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => toggle(item.id)}
                className={cn(
                  "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors disabled:opacity-50",
                  selected ? "border-transparent bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-white/10",
                )}
              >
                {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}{item.name}
              </button>
            );
          })}
          {!collections.data?.length && <p className="text-sm text-muted-foreground">You have no collections yet. Name your first one below.</p>}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          value={name}
          maxLength={COLLECTION_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }}
          placeholder="New collection"
          aria-label="New collection name"
          className="h-9 max-w-64 text-sm"
        />
        <Button type="button" variant="secondary" size="sm" className="h-9" onClick={add} disabled={!name.trim() || create.isPending || disabled}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Plus className="mr-1 h-4 w-4" />Add</>}
        </Button>
      </div>
    </div>
  );
}
