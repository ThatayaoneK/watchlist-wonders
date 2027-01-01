// Uses the live website like a person does: sign in, fill in an old bookmark, add a link.
import { chromium } from "@playwright/test";
import { temporaryPerson, withDetails } from "./person.mjs";
const SITE = process.argv[2] ?? "https://watch-wonders.web.app";

let failed = false;
const report = (good, text) => { if (!good) failed = true; console.log(`${good ? "PASS" : "FAIL"}  ${text}`); };
await temporaryPerson(async ({ email, password, library }) => {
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
      await page.getByPlaceholder(/youtube.com/).fill(url);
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
    }
  } catch (error) {
    report(false, `${error.message.split("\n")[0]} at ${page.url()}`);
    console.log((await page.locator("body").innerText().catch(() => "")).slice(0, 800));
    console.log([...new Set(refused)].slice(0, 10).join("\n"));
  } finally {
    await browser.close();
  }
}).catch((error) => report(false, error.message));
process.exit(failed ? 1 : 0);
