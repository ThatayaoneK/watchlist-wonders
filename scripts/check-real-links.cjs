// Reads real links and looks them up in the real title database. Saves nothing and needs no sign-in.
// TMDB_API_KEY=... node scripts/check-real-links.cjs   (after npm run stage:backend and an install in the stage)
const { runExtraction } = require("../.firebase/backend-stage/lib/enrich.js");
const cases = [
  ["YouTube trailer", { url: "https://www.youtube.com/watch?v=n9xhJrPXop4" }, "Dune"],
  ["YouTube series trailer", { url: "https://www.youtube.com/watch?v=HhesaQXLuRY" }, "Breaking Bad"],
  ["IMDb page", { url: "https://www.imdb.com/title/tt1375666/" }, "Inception"],
  ["Letterboxd page", { url: "https://letterboxd.com/film/parasite-2019/" }, "Parasite"],
  ["Netflix page", { url: "https://www.netflix.com/title/80057281" }, "Stranger Things"],
  ["Instagram reel", { url: "https://www.instagram.com/reel/DgyvqyJz0hF/?gwpx=test" }, null],
  ["Shared text", { url: null, text: "You have to watch Interstellar (2014)" }, "Interstellar"],
  ["Typed name", { url: null, typedTitle: "The Dark Knight" }, "The Dark Knight"],
  ["Typed series", { url: null, typedTitle: "Squid Game" }, "Squid Game"],
];
(async () => {
  let wrong = 0;
  for (const [name, input, expected] of cases) {
    const result = await runExtraction({ url: null, text: null, title: null, typedTitle: null, ...input }).catch((error) => ({ status: `error ${error.name}`, candidates: [] }));
    const [first] = result.candidates;
    // Posts have no title of their own, so what they say is printed for a person to judge.
    if (expected === null) {
      console.log(`POST  ${name}: ${result.status}, by ${result.source?.author}, picture ${Boolean(result.source?.thumbnailUrl)}, says ${JSON.stringify(result.source?.description?.slice(0, 1500) ?? null)}; found ${result.candidates.map((item) => `${item.title} (${item.mediaType} ${item.year}, ${item.voteCount} votes, score ${item.score}, ${JSON.stringify(item.breakdown)}, ${JSON.stringify(item.description?.slice(0, 160))}, ${JSON.stringify(item.episode)})`).join("; ") || "no title"}`);
      continue;
    }
    const good = result.status === "matched" && first?.title === expected;
    if (!good) wrong += 1;
    console.log(`${good ? "PASS" : "LOOK"}  ${name}: ${result.status}${result.incomplete ? " (title database not reachable)" : ""}, ${first ? `${first.title} (${first.year}), ${first.details?.genres?.join("/") ?? "no genres"}` : "no title"}; expected ${expected}`);
  }
  console.log(`${cases.filter(([, , expected]) => expected).length - wrong} of ${cases.filter(([, , expected]) => expected).length} found their title.`);
})();
