import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { scripts } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// Deploys happen only through Cloudflare's Git integration (AGENTS.md, Deploy).
test("no script runs the Cloudflare CLI", () => {
  const runs = Object.entries(scripts).filter(([, command]) => /\b(cf|wrangler)\b/.test(command));

  assert.deepEqual(runs.map(([name]) => name), []);
});
