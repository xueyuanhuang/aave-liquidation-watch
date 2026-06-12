import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const requiredFiles = [
  "public/index.html",
  "public/styles.css",
  "public/app.js",
  "public/manifest.webmanifest",
  "public/service-worker.js",
  "functions/api/account.js",
  "functions/api/risk.js",
  "functions/api/positions.js",
  "supabase/schema.sql",
  "wrangler.toml"
];

for (const file of requiredFiles) {
  await readFile(file, "utf8");
}

JSON.parse(await readFile("public/manifest.webmanifest", "utf8"));

const filesToCheck = [
  "public/app.js",
  "public/service-worker.js",
  "functions/api/account.js",
  "functions/api/risk.js",
  "functions/api/positions.js"
];

for (const file of filesToCheck) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}

console.log("Build check passed.");
