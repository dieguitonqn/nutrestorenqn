import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

// Changing the script on every build lets browsers detect new application versions.
const source = await readFile(new URL("../src/pwa/service-worker.js", import.meta.url), "utf8");
if (!source.includes("__PWA_BUILD_VERSION__")) throw new Error("Missing PWA build version placeholder");
await writeFile(new URL("../public/sw.js", import.meta.url), source.replaceAll("__PWA_BUILD_VERSION__", randomUUID()));
