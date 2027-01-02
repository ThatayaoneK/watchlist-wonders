// Uses the app on an Android emulator with the live project: sign in, share a link, fill in an old bookmark.
import { writeFileSync } from "node:fs";
import { adb, APP, nodes, OUT, quote, results, see, share, sharePicture, shell, sleep, step, tap, until } from "../stack/phone.mjs";
import { temporaryPerson, withDetails } from "./person.mjs";

await temporaryPerson(async ({ email, password, library }) => {
  shell("input keyevent KEYCODE_HOME");
  await until("the home screen to settle", () => nodes().length > 0, 120);
  adb("logcat", "-b", "all", "-c");
  await step("Sharing a YouTube trailer and signing in saves it with its title and genres", async () => {
    shell(`am force-stop ${APP}`);
    share({ text: "https://www.youtube.com/watch?v=HhesaQXLuRY" });
    await see("Sign in to finish saving the item you shared", 90);
    await tap("Email");
    shell(`input text ${quote(email)}`);
    await tap("Password");
    shell(`input text ${password}`);
    shell("input keyevent 66");
    await until("Breaking Bad in the library", async () => withDetails(await library(), "Breaking Bad"), 60);
    await see("Breaking Bad");
  });
  await step("Sharing an Instagram reel saves the series its caption names", async () => {
    shell("input keyevent KEYCODE_HOME");
    share({ text: "https://www.instagram.com/reel/DgyvqyJz0hF/?gwpx=test" });
    await until("The Good Daughter in the library", async () => withDetails(await library(), "The Good Daughter"), 60);
    await see("The Good Daughter");
  });
  await step("Sharing a screenshot saves the movie it shows", async () => {
    // The poster stands in for a screenshot of a post.
    const poster = await fetch("https://image.tmdb.org/t/p/w780/v31MsWhF9WFh7Qooq6xSBbmJxoG.jpg");
    if (!poster.ok) throw new Error(`The poster answered ${poster.status}`);
    writeFileSync(`${OUT}/poster.jpg`, Buffer.from(await poster.arrayBuffer()));
    adb("push", `${OUT}/poster.jpg`, "/sdcard/Pictures/watchmarks-poster.jpg");
    await sharePicture("/sdcard/Pictures/watchmarks-poster.jpg");
    await until("The Menu in the library", async () => withDetails(await library(), "The Menu"), 60);
  });
  await step("Find missing details fills in an old bookmark", async () => {
    await tap("Find missing details");
    await see("Checked", 60);
    await until("Parasite in the library", async () => withDetails(await library(), "Parasite"));
  });
  await step("A typed name finds its title", async () => {
    await tap("Add");
    await tap("Paste a link or type a title");
    shell("input text 'The%sDark%sKnight'");
    shell("input keyevent 66");
    await see("Tap the right one", 60);
    await tap("Movie · 2008");
    await see("Pick another title");
    shell("input swipe 500 1500 500 700 400");
    await sleep(800);
    await tap("Save");
    await until("The Dark Knight in the library", async () => withDetails(await library(), "The Dark Knight"), 60);
  });
});
writeFileSync(`${OUT}/results.txt`, `${results.join("\n")}\n`);
