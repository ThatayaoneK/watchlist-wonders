// Reads real links and looks them up in the real title database. Saves nothing and needs no sign-in.
// TMDB_API_KEY=... node scripts/check-real-links.cjs   (after npm run stage:backend and an install in the stage)
const { runExtraction } = require("../.firebase/backend-stage/lib/enrich.js");
const { fetchUrl } = require("../.firebase/backend-stage/lib/enrichment/fetchUrl.js");
const TIKTOK = "https://www.tiktok.com/@netflix/video/7267981440497782058";
const cases = [
  ["YouTube trailer", { url: "https://www.youtube.com/watch?v=n9xhJrPXop4" }, "Dune"],
  ["YouTube series trailer", { url: "https://www.youtube.com/watch?v=HhesaQXLuRY" }, "Breaking Bad"],
  ["IMDb page", { url: "https://www.imdb.com/title/tt1375666/" }, "Inception"],
  ["Letterboxd page", { url: "https://letterboxd.com/film/parasite-2019/" }, "Parasite"],
  ["Netflix page", { url: "https://www.netflix.com/title/80057281" }, "Stranger Things"],
  ["Instagram reel", { url: "https://www.instagram.com/reel/DgyvqyJz0hF/?gwpx=test" }, "The Good Daughter"],
  ["TikTok, hashtag", { url: "https://www.tiktok.com/@netflix/video/7267981440497782058" }, "BEEF"],
  ["TikTok, hashtag in a sentence", { url: "https://www.tiktok.com/@netflix/video/7503537740814814506" }, "Nonnas"],
  ["TikTok, among hashtags", { url: "https://www.tiktok.com/@netflix/video/7267239255016131886" }, "Painkiller"],
  ["TikTok, long caption", { url: "https://www.tiktok.com/@netfli804/video/7521531668897778957" }, "The Rookie"],
  ["TikTok, scene", { url: "https://www.tiktok.com/@sunshine.em2/video/7191112088272588058" }, "The Menu"],
  ["Facebook video", { url: "https://www.facebook.com/primemovies/videos/forever-watching-this-scene-every-time-it-comes-up-the-notebook/4286911434858904/" }, "The Notebook"],
  ["Facebook video, other wording", { url: "https://www.facebook.com/bfmamatalk/videos/just-saw-this-clip-on-the-movie-the-internship-and-had-to-share/802460039802415/" }, "The Internship"],
  ["Shared text", { url: null, text: "You have to watch Interstellar (2014)" }, "Interstellar"],
  ["Typed name", { url: null, typedTitle: "The Dark Knight" }, "The Dark Knight"],
  ["Typed series", { url: null, typedTitle: "Squid Game" }, "Squid Game"],
];
(async () => {
  let wrong = 0;
  // Says why a site can't be read. A site can treat this machine and the live one differently.
  for (const url of [`https://www.tiktok.com/oembed?url=${encodeURIComponent(TIKTOK)}`, TIKTOK, "https://en.wikipedia.org/w/api.php?action=query&format=json&titles=Inception"]) {
    const answer = await fetchUrl(url, { maxRedirects: 5 }).then((r) => `${r.status} ${r.headers["content-type"]} ${r.body.length} bytes ${r.text().replace(/\s+/g, " ").slice(0, 120)}`, (error) => `${error.code ?? error.name} ${error.message}`);
    console.log(`SITE  ${new URL(url).hostname}${new URL(url).pathname}: ${answer}`);
  }
  console.log(`Pictures and videos are ${process.env.GEMINI_API_KEY ? "looked at" : "not looked at: no GEMINI_API_KEY"}.`);
  for (const [name, input, expected] of cases) {
    const result = await runExtraction({ url: null, text: null, title: null, typedTitle: null, ...input }).catch((error) => ({ status: `error ${error.name}`, candidates: [] }));
    const [first] = result.candidates;
    const good = result.status === "matched" && first?.title === expected;
    const offered = !good && result.candidates.some((item) => item.title === expected);
    if (!good && !offered) wrong += 1;
    console.log(`${good ? "PASS" : offered ? "PASS (offered as a choice)" : "LOOK"}  ${name}: ${result.status}${result.incomplete ? " (title database not reachable)" : ""}, ${first ? `${first.title} (${first.year}), ${first.details?.genres?.join("/") ?? "no genres"}` : "no title"}; expected ${expected}. Post: ${JSON.stringify((result.source?.title ?? "not readable").slice(0, 90))}, picture ${Boolean(result.source?.thumbnailUrl)}`);
  }
  console.log(`${cases.length - wrong} of ${cases.length} found or offered their title.`);
})();
