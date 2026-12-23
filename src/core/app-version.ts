import { readFileSync } from "node:fs";

// Resolves to the project root from both src/core and dist/core, including
// inside the packaged app, where package.json ships next to dist.
const packageJson = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8")
) as { version: string };

export const appVersion = packageJson.version;
