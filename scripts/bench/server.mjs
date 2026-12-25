import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED = "/opt/pw-browsers/chromium";
const REPLAY_DIR = process.env.REPLAY_DIR ?? path.join(os.tmpdir(), "replay");

export const launch = () => chromium.launch(existsSync(BUNDLED) ? { executablePath: BUNDLED } : {});

/** Starts a built checkout on recorded replies. `clock` and `fail` are the control files of replay.mjs. */
export async function serve(dir, port, env = {}) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "bench-"));
  const log = path.join(tmp, "upstream.log");
  const clock = path.join(tmp, "clock");
  const fail = path.join(tmp, "fail");
  writeFileSync(log, "");
  writeFileSync(clock, "0");
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
    cwd: dir,
    stdio: "ignore",
    env: { ...process.env, NODE_OPTIONS: `--import ${path.join(HERE, "replay.mjs")}`, REPLAY_DIR, REPLAY_LOG: log, REPLAY_CLOCK: clock, REPLAY_FAIL: fail, ...env },
  });
  for (let i = 0; i < 80; i++) {
    if (await fetch(`http://127.0.0.1:${port}/`).then((res) => res.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return { child, clock, fail, calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}
