// Prepares the backend for a host other than Firebase in .firebase/backend-stage. See docs/deployment.md.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const stage = resolve(root, ".firebase/backend-stage");
const from = resolve(root, ".firebase/functions-stage");
execFileSync(process.execPath, [process.env.npm_execpath, "run", "stage:functions"], { cwd: root, stdio: "inherit" });

// The link to the host project in .vercel is kept.
await mkdir(resolve(stage, "api"), { recursive: true });
for (const name of ["lib", "shared"]) {
  await rm(resolve(stage, name), { recursive: true, force: true });
  await cp(resolve(from, name), resolve(stage, name), { recursive: true });
}
const pkg = JSON.parse(await readFile(resolve(from, "package.json"), "utf8"));
await writeFile(resolve(stage, "package.json"), JSON.stringify({
  name: "watchmarks-backend", private: true, engines: { node: "22.x" },
  dependencies: { ...pkg.dependencies, "@vercel/functions": "^4.0.0" },
}, null, 2));
await writeFile(resolve(stage, "vercel.json"), JSON.stringify({
  framework: null,
  // Cape Town, next to the database in africa-south1.
  regions: ["cpt1"],
  functions: { "api/index.js": { maxDuration: 60 } },
  // Keeps the Instagram and TikTok sign-ins alive.
  crons: [{ path: "/keepSocialConnected", schedule: "0 4 * * *" }],
  rewrites: [{ source: "/(.*)", destination: "/api" }],
}, null, 2));
await writeFile(resolve(stage, "api/index.js"), `const { waitUntil } = require("@vercel/functions");
const { createStandaloneApp } = require("../lib/standalone.js");
const app = createStandaloneApp({ runInBackground: waitUntil });
module.exports = async (request, response) => (await app)(request, response);
`);
console.log("Staged the backend at .firebase/backend-stage");
