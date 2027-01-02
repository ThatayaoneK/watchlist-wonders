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
  ["TikTok, name in the caption", { url: "https://www.tiktok.com/@yup_itsprim/video/7620883900390264084" }, "Siren"],
  ["TikTok, list", { url: "https://www.tiktok.com/@tv_friend/video/7629511555251588365" }, "Prison Break"],
  ["Facebook video", { url: "https://www.facebook.com/primemovies/videos/forever-watching-this-scene-every-time-it-comes-up-the-notebook/4286911434858904/" }, "The Notebook"],
  ["Facebook video, other wording", { url: "https://www.facebook.com/bfmamatalk/videos/just-saw-this-clip-on-the-movie-the-internship-and-had-to-share/802460039802415/" }, "The Internship"],
  ["YouTube scene named by a quote", { url: "https://www.youtube.com/watch?v=pXw0ElmFIQU" }, "There Will Be Blood"],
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
  // TEMPORARY: the shape of TikTok's embed page, and where short links lead.
  for (const id of ["7267981440497782058", "6718335390845095173"]) {
    const answer = await fetchUrl(`https://www.tiktok.com/embed/v2/${id}`, { maxRedirects: 5 }).catch((error) => ({ status: error.code ?? error.message, text: () => "" }));
    const html = answer.text();
    const state = html.match(/<script[^>]*__FRONTITY_CONNECT_STATE__[^>]*>([\s\S]*?)<\/script>/);
    console.log(`EMBED ${id}: ${answer.status} ${html.length} state ${Boolean(state)}`);
    if (state) for (const [key, page] of Object.entries(JSON.parse(state[1]).source?.data ?? {})) console.log(`EMBED ${key} ${Object.keys(page)} ${JSON.stringify(page.videoData ?? null).slice(0, 2500)}`);
  }
  for (const url of ["https://vm.tiktok.com/ZTR45GpSF/", "https://vt.tiktok.com/ZSe4FqkKd", "https://www.tiktok.com/t/ZTRC5xgJp"]) {
    console.log(`SHORT ${url}: ${await fetchUrl(url, { maxRedirects: 5 }).then((r) => `${r.status} ${r.url.slice(0, 200)}`, (error) => `${error.code} ${error.message}`)}`);
  }
  for (const [name, input, expected] of cases) {
    const result = await runExtraction({ url: null, text: null, title: null, typedTitle: null, ...input }).catch((error) => ({ status: `error ${error.name}`, candidates: [] }));
    const [first] = result.candidates;
    const good = result.status === "matched" && first?.title === expected;
    const offered = !good && result.candidates.some((item) => item.title === expected);
    if (!good && !offered) wrong += 1;
    console.log(`${good ? "PASS" : offered ? "PASS (offered as a choice)" : "LOOK"}  ${name}: ${result.status}${result.incomplete ? " (title database not reachable)" : ""}, ${first ? `${first.title} (${first.year}), ${first.details?.genres?.join("/") ?? "no genres"}` : "no title"}; expected ${expected}. Post: ${JSON.stringify((result.source?.title ?? "not readable").slice(0, 90))}, picture ${Boolean(result.source?.thumbnailUrl)}`);
  }
  // Pictures as a screenshot would show them: a scene without any words, and one poster.
  if (process.env.GEMINI_API_KEY) {
    const pictures = [["movie", "The Menu", 2022, "backdrops"], ["movie", "Nonnas", 2025, "backdrops"], ["tv", "BEEF", 2023, "backdrops"], ["movie", "Past Lives", 2023, "backdrops"], ["tv", "Blood & Water", 2020, "backdrops"], ["movie", "The Menu", 2022, "posters"]];
    const tmdb = (path) => fetch(`https://api.themoviedb.org/3${path}${path.includes("?") ? "&" : "?"}api_key=${process.env.TMDB_API_KEY}`).then((answer) => answer.json());
    let seen = 0;
    await Promise.all(pictures.map(async ([type, name, year, kind]) => {
      const { results } = await tmdb(`/search/${type}?query=${encodeURIComponent(name)}&${type === "tv" ? "first_air_date_year" : "year"}=${year}`);
      // Pictures without a language have no words on them.
      const images = await tmdb(`/${type}/${results[0].id}/images?include_image_language=${kind === "posters" ? "en" : "null"}`);
      const file = images[kind][Math.min(2, images[kind].length - 1)].file_path;
      const data = Buffer.from(await (await fetch(`https://image.tmdb.org/t/p/w780${file}`)).arrayBuffer()).toString("base64");
      const result = await runExtraction({ url: null, text: null, title: null, typedTitle: null, image: { mimeType: "image/jpeg", data } });
      const good = result.candidates.some((item) => item.tmdbId === results[0].id);
      if (good) seen += 1;
      console.log(`${good ? "PASS" : "LOOK"}  Picture (${kind}) of ${name}: ${result.status}${result.incomplete ? ", no answer" : ""}, ${result.candidates.map((item) => `${item.title} (${item.year})`).join(" / ") || "no title"}`);
    }));
    console.log(`${seen} of ${pictures.length} pictures recognised.`);
  }
  console.log(`${cases.length - wrong} of ${cases.length} found or offered their title.`);
})();
