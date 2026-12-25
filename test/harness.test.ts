import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { missingTimeframes, toolbarAgainstChart } from "../lib/verify";

test("the verification skill names checks 1 through 7 and the screenshot harness", () => {
  const skill = readFileSync("skills/verify-chart/SKILL.md", "utf8");
  const harness = readFileSync("scripts/verify-ui.mjs", "utf8");
  for (const phrase of ["Self-contained", "Timeframes", "Toolbar", "Contrast", "Simulate", "Position value", "Viewport", "screenshot"]) {
    assert.ok(skill.includes(phrase), phrase);
  }
  for (const phrase of ["toolbarAgainstChart", "themeContrastFailures", "checkViewport", "screenshot", "data-simulate-toggle", "data-invert-pair"]) {
    assert.ok(harness.includes(phrase), phrase);
  }
});

test("the v1 toolbar, far above the chart, fails the geometry check", () => {
  const toolbar = { top: 120, right: 700, bottom: 160, left: 40 };
  const canvas = { top: 640, right: 1100, bottom: 1100, left: 40 };
  const result = toolbarAgainstChart(toolbar, canvas);
  assert.equal(result.ok, false);
});

test("a toolbar sitting on the chart edge passes", () => {
  const toolbar = { top: 180, right: 1100, bottom: 214, left: 40 };
  const canvas = { top: 215, right: 1100, bottom: 760, left: 40 };
  const result = toolbarAgainstChart(toolbar, canvas);
  assert.equal(result.ok, true);
});

test("the v1 timeframe set fails because 1D, 3D and 1W are absent", () => {
  const missing = missingTimeframes(["15m", "1h", "4h", "1d"]);
  assert.ok(missing.some((item) => item.includes("1D")));
  assert.ok(missing.some((item) => item.includes("3D")));
  assert.ok(missing.some((item) => item.includes("1W")));
});

test("the current timeframe set includes the required frames", () => {
  assert.deepEqual(missingTimeframes(["1m", "5m", "15m", "1h", "4h", "1D", "3D", "1W"]), []);
});
