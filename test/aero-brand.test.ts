import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the header and favicon use the official Aero files and link to the Aero app", () => {
  const icon = readFileSync("public/aero-icon.svg", "utf8");
  const appIcon = readFileSync("app/icon.svg", "utf8");
  assert.equal(icon, appIcon);
  assert.match(icon, /fill="#8C9FFF"/);
  assert.match(icon, /fill="#154AFA"/);
  assert.match(icon, /fill="#FF1100"/);
  assert.equal(readFileSync("app/favicon.ico").equals(readFileSync("public/favicon.ico")), true);

  const header = readFileSync("components/Dashboard.tsx", "utf8");
  assert.match(header, /href="https:\/\/app\.aero\.xyz"/);
  assert.match(header, /target="_blank"/);
  assert.match(header, /rel="noopener noreferrer"/);
  assert.match(header, /app\.aero\.xyz/);
  assert.doesNotMatch(readFileSync("components/AeroMark.tsx", "utf8"), /M4 24\.5/);
});
