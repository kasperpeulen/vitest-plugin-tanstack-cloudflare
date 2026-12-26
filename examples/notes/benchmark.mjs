// The 500 tests of this app in each way to run them, in turn, so that what
// else the computer does reaches all of them: node benchmark.mjs [rounds] [names...]
import { spawnSync } from "node:child_process";
import { cpus, loadavg } from "node:os";
import { stripVTControlCharacters } from "node:util";

const vitest = ["vitest", "run"];
const screenshots = [...vitest, "-c", "vitest.vrt.config.ts"];
const runs = {
  fast: { command: vitest, mode: "fast" },
  fidelity: { command: vitest, mode: "fidelity" },
  "fast-1-tab": { command: [...vitest, "--maxWorkers=1"], mode: "fast" },
  "fidelity-1-tab": { command: [...vitest, "--maxWorkers=1"], mode: "fidelity" },
  "fast-screenshots": { command: screenshots, mode: "fast" },
  "fidelity-screenshots": { command: screenshots, mode: "fidelity" },
  playwright: { command: ["playwright", "test"] },
  "playwright-1-worker": { command: ["playwright", "test", "--workers=1"] },
};

const [rounds = "3", ...names] = process.argv.slice(2);
const chosen = names.length ? names : Object.keys(runs);

function run({ command, mode }) {
  const start = performance.now();
  const env = {
    ...process.env,
    TANSTACK_CLOUDFLARE_MODE: mode ?? "",
    // As in the scripts of package.json, and for Playwright too.
    NODE_COMPILE_CACHE: "node_modules/.cache/node",
  };
  const { status, signal, stdout, stderr } = spawnSync("pnpm", ["exec", ...command], {
    env,
    encoding: "utf8",
    maxBuffer: Infinity,
  });
  const seconds = (performance.now() - start) / 1000;
  if (status !== 0 || !/\b500 passed\b/.test(stripVTControlCharacters(stdout)))
    throw new Error(`Not all passed (${signal ?? status}):\n${stdout}\n${stderr}`);
  return seconds;
}

if (chosen.some((name) => name.startsWith("playwright"))) {
  const { status } = spawnSync("pnpm", ["exec", "vite", "build"], { stdio: "inherit" });
  if (status !== 0) throw new Error("The app does not build.");
}
console.log(`${cpus()[0].model}, ${cpus().length} threads, Node.js ${process.version}`);
const measured = Object.fromEntries(chosen.map((name) => [name, []]));
// The first round fills Vite's cache and does not count.
for (let round = 0; round <= Number(rounds); round++) {
  for (const name of chosen) {
    if (round === 0 && name.startsWith("playwright")) continue;
    const load = loadavg()[0].toFixed(1);
    const seconds = run(runs[name]);
    console.log(`${round || "warm-up"} ${name} ${seconds.toFixed(2)} s (load before: ${load})`);
    if (round > 0) measured[name].push(seconds);
  }
}
console.log("\n| 500 tests | median | per test | runs |\n| --- | ---: | ---: | --- |");
for (const [name, all] of Object.entries(measured)) {
  const sorted = all.toSorted((a, b) => a - b);
  const [low, high] = [Math.ceil, Math.floor].map((to) => sorted[to(sorted.length / 2 - 0.5)]);
  const median = (low + high) / 2;
  const each = all.map((seconds) => seconds.toFixed(2)).join(" · ");
  console.log(`| ${name} | ${median.toFixed(2)} s | ${(median * 2).toFixed(1)} ms | ${each} |`);
}
