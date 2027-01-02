import type { Bookmark, BookmarkCollection } from "@watchmarks/shared/database";
import { libraryCsv, libraryFileName } from "@watchmarks/shared/libraryFile";
import SaveFile from "../modules/save-file";

/** Lets the person choose where the file goes. False when they chose no place. */
export async function saveLibraryCopy(bookmarks: Bookmark[], collections: BookmarkCollection[]): Promise<boolean> {
  if (!SaveFile) throw new Error("Files can't be saved on this device");
  return SaveFile.save(libraryFileName(), "text/csv", libraryCsv(bookmarks, collections));
}
