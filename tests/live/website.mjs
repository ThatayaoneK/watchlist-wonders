// Uses the live website like a person does: sign in, fill in an old bookmark, add a link.
import { chromium } from "@playwright/test";
import { temporaryPerson, withDetails } from "./person.mjs";
const SITE = process.argv[2] ?? "https://watch-wonders.web.app";

let failed = false;
const report = (good, text) => { if (!good) failed = true; console.log(`${good ? "PASS" : "FAIL"}  ${text}`); };
await temporaryPerson(async ({ email, password, library, picture, exists }) => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  const refused = [];
  page.on("console", (message) => { if (message.type() === "error") refused.push(message.text().slice(0, 200)); });
  try {
    await page.goto(`${SITE}/auth`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").first().fill(password);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL("**/library", { timeout: 30_000 });
    report(true, "Signing in opens the library");

    await page.getByRole("button", { name: "Find missing details" }).click({ timeout: 20_000 });
    await page.getByText(/^Checked \d+\. /).waitFor({ timeout: 45_000 });
    report(withDetails(await library(), "Parasite"), `Find missing details: ${(await library()).map((item) => item.media?.title ?? item.title)}`);

    for (const [url, expected] of [["https://www.youtube.com/watch?v=HhesaQXLuRY", "Breaking Bad"], ["https://www.instagram.com/reel/DgyvqyJz0hF/?gwpx=test", "The Good Daughter"]]) {
      await page.goto(`${SITE}/new`);
      await page.getByLabel("Link or title").fill(url);
      await page.getByText(expected).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
      const title = await page.getByLabel("Title *").inputValue({ timeout: 5_000 }).catch(() => "not shown");
      report(title === expected, `${url} fills in the title: ${title}`);
      await page.getByRole("button", { name: /Save/ }).last().click({ timeout: 10_000 });
      await page.waitForURL("**/b/**", { timeout: 30_000 });
      const saved = (await library()).find((item) => item.media?.title === expected);
      report(saved?.media.genres?.length > 0, `Saving opens the item: ${saved?.media.title} (${saved?.media.releaseYear}), ${saved?.media.type}, ${saved?.media.genres}`);
      if (expected !== "Breaking Bad") continue;
      await page.getByRole("button", { name: /^Tomorrow/ }).click({ timeout: 10_000 });
      await page.getByRole("button", { name: "Done" }).click({ timeout: 10_000 });
      await page.getByText(/^Reminder: Tomorrow/).waitFor({ timeout: 10_000 });
      await page.getByRole("link", { name: /^Notifications/ }).first().click();
      await page.getByText("Coming up", { exact: true }).waitFor({ timeout: 10_000 });
      report((await library()).some((item) => item.media?.title === expected && item.library.scheduledAt), "A reminder can be set after saving, and the bell lists it");

      const opened = `${SITE}/b/${saved.id}`;
      await page.goto(opened);
      const services = page.locator("a", { hasText: /Stream|Rent|Buy/ });
      await page.getByLabel(/^Country/).selectOption("US", { timeout: 15_000 });
      await services.first().waitFor({ timeout: 15_000 });
      report(true, `Where to watch: ${(await services.allInnerTexts()).map((text) => text.replace(/\s+/g, " ")).join(", ")}`);
      await page.getByText(/Bryan Cranston/).first().waitFor({ timeout: 15_000 });
      report(true, "The cast is listed");
      await page.getByRole("button", { name: "Rate 4 stars" }).click({ timeout: 10_000 });
      await page.getByText("4/5").waitFor({ timeout: 10_000 });
      report((await library()).some((item) => item.id === saved.id && item.library.rating === 4), "A star rating is saved");
      await page.getByRole("button", { name: "I watched S1 E1" }).click({ timeout: 10_000 });
      await page.getByText(/You stopped at S1 E1/).waitFor({ timeout: 10_000 });
      await page.getByRole("button", { name: "I watched S1 E2" }).waitFor({ timeout: 10_000 });
      // The page shows it before the server has it.
      const stored = async () => (await library()).some((item) => item.id === saved.id && item.library.episodesWatched === 1 && item.library.totalEpisodes > 50);
      let marked = await stored();
      for (let tries = 0; !marked && tries < 10; tries++) { await page.waitForTimeout(1_000); marked = await stored(); }
      report(marked, "An episode can be marked as watched");
      await page.getByRole("button", { name: "Trailer" }).click({ timeout: 10_000 });
      const player = page.frameLocator("iframe[title$=trailer]");
      await player.locator("video, .ytp-error, #player").first().waitFor({ timeout: 20_000 });
      report(true, "The trailer opens on the page");
      await page.getByRole("button", { name: "Close" }).first().click();
      await page.getByRole("button", { name: "Similar", exact: true }).click();
      const similar = page.getByRole("button", { name: /^Add / });
      await similar.first().waitFor({ timeout: 15_000 });
      report(true, `Similar titles: ${await similar.count()}`);
    }

    await page.goto(`${SITE}/share-target?text=${encodeURIComponent("https://www.tiktok.com/@netflix/video/7267981440497782058")}`);
    let tiktok;
    for (let tries = 0; !tiktok && tries < 45; tries++) { await page.waitForTimeout(1_000); tiktok = (await library()).find((item) => item.source?.platform === "tiktok"); }
    await page.goto(`${SITE}/b/${tiktok.id}`);
    await page.getByRole("button", { name: "Find the title" }).click({ timeout: 20_000 });
    await page.getByText("No title found").waitFor({ timeout: 60_000 });
    const poster = Buffer.from(await (await fetch("https://image.tmdb.org/t/p/w780/v31MsWhF9WFh7Qooq6xSBbmJxoG.jpg")).arrayBuffer());
    await page.getByLabel("Screenshot").setInputFiles({ name: "screenshot.jpg", mimeType: "image/jpeg", buffer: poster });
    await page.getByText(/^(Title found|The Menu)$/).first().waitFor({ timeout: 60_000 });
    const named = (await library()).find((item) => item.id === tiktok.id);
    report(named.media.title === "The Menu" || named.resolution.candidates?.some((item) => item.title === "The Menu"), `A screenshot added to a TikTok: ${named.resolution.status}, ${named.media.title}`);

    await page.goto(`${SITE}/new`);
    await page.getByLabel("Link or title").fill("Dune");
    const before = (await library()).length;
    await page.getByRole("button", { name: "Search", exact: true }).last().click();
    await page.getByText("Pick the right title").waitFor({ timeout: 30_000 });
    report((await library()).length === before, "A typed title is not saved before one is picked");
    await page.getByRole("button", { name: /Dune.*1984/s }).first().click();
    await page.getByRole("button", { name: /^Save to/ }).click({ timeout: 10_000 });
    await page.waitForURL("**/b/**", { timeout: 60_000 });
    report((await library()).some((item) => item.media?.title === "Dune" && item.media.releaseYear === 1984), "The picked title is the one that is saved");

    await page.goto(`${SITE}/share-target?text=${encodeURIComponent("Three to watch:\n1. Prision Break\n2. Severance\n3. Interstellar")}`);
    await page.waitForURL("**/post/**", { timeout: 60_000 });
    await page.getByRole("button", { name: "Save 3 titles" }).click({ timeout: 20_000 });
    await page.getByText("3 titles saved.").first().waitFor({ timeout: 30_000 });
    const names = (await library()).map((item) => item.media?.title);
    report(["Prison Break", "Severance", "Interstellar"].every((name) => names.includes(name)), "A post with three titles is saved as three items");

    await page.goto(`${SITE}/library`);
    await page.getByRole("button", { name: "Select", exact: true }).click({ timeout: 20_000 });
    await page.getByRole("checkbox", { name: "Parasite" }).first().click();
    await page.getByRole("button", { name: "Watched", exact: true }).click();
    await page.getByText("1 item marked as watched").first().waitFor({ timeout: 10_000 });
    report((await library()).some((item) => item.media?.title === "Parasite" && item.library.state === "watched"), "A poster can be selected and marked as watched");

    await page.goto(`${SITE}/settings`);
    await page.getByLabel("Profile picture file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: await page.screenshot() });
    const shown = page.getByRole("img", { name: "Profile" }).first();
    await shown.waitFor({ timeout: 30_000 });
    await page.reload();
    await shown.waitFor({ timeout: 30_000 });
    report(await picture(), "A profile picture is saved and still shows after reloading");
    await page.getByLabel("Display name").fill("Live Check");
    await page.getByRole("button", { name: "Save profile" }).click();
    await page.getByRole("button", { name: "Account menu" }).filter({ visible: true }).getByText("Live Check").waitFor({ timeout: 30_000 });
    report(true, "A name is saved and shows at the top");
    await page.getByRole("button", { name: "Delete my account" }).click({ timeout: 15_000 });
    await page.getByLabel("Type DELETE to confirm").fill("DELETE");
    await page.getByRole("button", { name: "Delete everything" }).click();
    await page.waitForURL("**/auth", { timeout: 60_000 });
    report((await library()).length === 0 && !(await exists()), "Deleting the account removes the library and the sign-in");
    report(!(await picture()), "Deleting the account removes the profile picture");
  } catch (error) {
    report(false, `${error.message.split("\n")[0]} at ${page.url()}`);
    console.log((await page.locator("body").innerText().catch(() => "")).slice(0, 800));
    console.log([...new Set(refused)].slice(0, 10).join("\n"));
  } finally {
    await browser.close();
  }
}).catch((error) => report(false, error.message));
process.exit(failed ? 1 : 0);
