# Shared posts with several titles

One shared post can name many titles, and one title can be named by many posts. The post is therefore a record of its own, apart from the items in the library.

## What is stored

`users/{uid}/captures/post_{hash}`, with `record: "post"`. The hash comes from the post's normalised link, so sharing it again finds the same record. A share without a link uses its text. The collection is readable by its owner and written only by the server, as before, so the Firestore rules did not change. Posts have `capturedAt` instead of `createdAt`, which keeps them out of the save history query.

| Field | Meaning |
| --- | --- |
| `url`, `platform`, `kind`, `author`, `title`, `thumbnailUrl`, `publishedAt` | Where it is from |
| `caption` | The words of the post with their line breaks, up to 20,000 characters |
| `comments`, `transcript` | Text that was pasted, or comments YouTube's own service gave |
| `extraction` | `pending`, `processing`, `completed`, `partial` or `failed`, and `no_text`, `reader_busy` or `title_database` |
| `seen` | Whether a model looked at the picture or the video. The screens say so, and say when a video was not heard |
| `titles[]` | `mention` (the words in the post), `title`, `mediaType`, `releaseYear`, `confidence`, `certain`, `method`, `match` (TMDB id, title, year, poster), up to five `options`, `status` and `bookmarkId` |
| `bookmarkIds[]` | The items this post leads to |
| `isList`, `review` | Whether there is a choice to make, and whether it is still open |

The save history record (`captures/{requestId}`) gets `postId`, and for a list also `status: "needs_review"` and `titleCount`. Its `response`, and what `captureBookmark` answers, keep their old shape, because installed app versions check it strictly. Those versions show such a share as still processing, so publish a new app together with the backend.

## Finding titles

1. The caption is read from the site, as described in `capture-pipeline.md`.
2. Gemini lists every movie and series the words, picture or YouTube video name: the words used, the official English title, the type and the year. It leaves out actors, directors, hashtags and titles mentioned in passing. Posts that clearly name one title and have no room for more don't ask the model.
3. Without an answer from the model, numbered, bulleted and headed lists and names with a year are still read by `mentionsFromText`. The post is then `partial`.
4. Each title is looked up on TMDB by itself, with its type, year and the names it has in other countries. `certain` needs the automatic score in `capture-pipeline.md` and no equal rival. Everything else asks the person to check, and is never ticked for them.

A post about one title is saved at once, as before. Two or more titles wait for a choice, and nothing is added to the library until then.

**Another model:** `recogniseTitles` and `recogniseText` in `functions/src/extraction/recognise.ts` are the only functions that know Gemini.

## Choosing and saving

`reviewPost` saves the chosen titles in one transaction: all or none, and doing it twice changes nothing. A title that is already in the library is only linked to the post. Its notes, collections and details are not touched. It also corrects a match, adds a missing title, removes or restores one, closes the list, and deletes the post.

- Deleting an item keeps its posts, and the title can be saved again from there. Deleting a post keeps its items.
- A link that could not be read is kept as an item. Once its titles are chosen, that item goes, unless the person added something to it.
- Correcting an item's match updates the posts that lead to it.

`readPost` reads a post again, or reads pasted text. The text is stored before it is read, so a failure loses nothing and "Try again" continues from there. A reading that was cut off can be started again after two minutes.

## Comments and transcripts

- Comments come from YouTube's Data API when `YOUTUBE_API_KEY` is set. Without the key, and for every other platform, the person pastes them. Instagram, Facebook and TikTok give apps no access to the comments under someone else's post, and Watchmarks does not go around that.
- No platform offers a transcript of someone else's video through an official service, so a transcript is always pasted. For YouTube, Gemini looks at the first 150 seconds of the public video itself.
- Every title shows where it was found.

## Search

`searchPosts` in `packages/shared/src/posts.ts` searches titles, captions, creators, comments, transcripts and links, and ignores capitals and accents. It runs on the device over the posts that are already loaded, so it needs no index or service, costs nothing beyond reading each post from Firestore, and works offline in the app. A phone keeps a copy and receives only changes. The website reads all posts once for each visit, one Firestore read each, of the 50,000 that are free per day. Searching a thousand long posts takes well under a second.

With several thousand posts for one person, a search service such as Typesense or Algolia can replace this one function.
