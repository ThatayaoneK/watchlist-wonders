import { File } from "expo-file-system";
import { ResultCode, startActivityAsync } from "expo-intent-launcher";
import type { Bookmark, BookmarkCollection } from "@watchmarks/shared/database";
import { libraryCsv, libraryFileName } from "@watchmarks/shared/libraryFile";

/** Lets the person choose where the file goes, with Android's own screen. False when they chose no place. */
export async function saveLibraryCopy(bookmarks: Bookmark[], collections: BookmarkCollection[]): Promise<boolean> {
  const { resultCode, data } = await startActivityAsync("android.intent.action.CREATE_DOCUMENT", {
    type: "text/csv", category: "android.intent.category.OPENABLE", extra: { "android.intent.extra.TITLE": libraryFileName() },
  });
  if (resultCode !== ResultCode.Success || !data) return false;
  new File(data).write(libraryCsv(bookmarks, collections));
  return true;
}
