import { useState } from "react";
import { clearIndexedDbPersistence, terminate } from "firebase/firestore";
import { Loader2, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSafeErrorMessage } from "@/lib/errorMessage";
import { db } from "@/lib/firebase";
import { authService } from "@/services/auth";
import { deleteAccount } from "@/services/functions";

export function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (next: boolean) => { if (busy) return; setOpen(next); setWord(""); setError(null); };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try { await deleteAccount(); } catch (cause) {
      setBusy(false);
      setError(getSafeErrorMessage(cause, "Your account could not be deleted. Please try again."));
      return;
    }
    // The browser keeps a copy of the library for when there is no connection.
    await authService.signOut().catch(() => undefined);
    await terminate(db).then(() => clearIndexedDbPersistence(db)).catch(() => undefined);
    window.location.assign("/auth");
  };

  return (
    <>
      <Button variant="ghost" onClick={() => change(true)} className="mt-2 w-full text-destructive hover:bg-destructive/10 hover:text-destructive"><Trash2 className="mr-2 h-4 w-4" />Delete my account</Button>
      <AlertDialog open={open} onOpenChange={change}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete my account</AlertDialogTitle>
            <AlertDialogDescription>This deletes your library, collections, notes, ratings, reminders, files and sign-in, here and in the Android app. It can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <form id="delete-account" className="space-y-2" onSubmit={(event) => { event.preventDefault(); void remove(); }}>
            <label htmlFor="delete-word" className="text-sm">Type DELETE to confirm</label>
            <Input id="delete-word" value={word} onChange={(event) => setWord(event.target.value)} autoComplete="off" disabled={busy} />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </form>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <Button type="submit" form="delete-account" variant="destructive" disabled={busy || word.trim().toUpperCase() !== "DELETE"}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Delete everything</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
