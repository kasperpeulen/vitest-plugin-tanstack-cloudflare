import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// The browser of the screenshots: Chromium in Docker, in the image of
// docker/Dockerfile. Vitest's global setup starts it, and it stays up for the
// next run. After test/vrt-browser.ts of mealdrop-lfs.

// By digest: the same Chromium, fonts and libraries for as long as it stays.
// .github/workflows/ci.yml pulls it too.
const version = "1.66.0";
const image =
  "ghcr.io/kasperpeulen/vitest-plugin-tanstack-cloudflare/chromium:1.66.0@sha256:e65c54a18131859063aeb3f8a053a6769c18b18693045d95f3ebd0f027faf9a3";
const container = `vrt-chromium-${version}`;
const port = 47166;

export const endpoint = `ws://127.0.0.1:${port}/`;

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

function state(): string | undefined {
  try {
    return docker("inspect", "--format", "{{.Config.Image}} {{.State.Running}}", container);
  } catch {
    return undefined;
  }
}

/** The directory of the project's own Playwright, which has to be the one of the image. */
function playwrightCore(): string {
  const manifest = [
    "@vitest/browser-playwright",
    "playwright/package.json",
    "playwright-core/package.json",
  ].reduce((from, id) => createRequire(from).resolve(id), import.meta.url);
  const { version: installed } = JSON.parse(readFileSync(manifest, "utf8")) as { version: string };
  if (installed !== version) {
    throw new Error(
      `The screenshots need playwright ${version}, as in their image, and this is ${installed}.`,
    );
  }
  return path.dirname(manifest);
}

async function answers(): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
}

export async function setup(): Promise<void> {
  // Also for a container that is up, as this project may not have started it.
  const core = playwrightCore();
  const current = state();
  if (current !== `${image} true`) {
    if (current !== undefined) docker("rm", "--force", container);
    // The page opens the servers of Vitest on 127.0.0.1, so on the network of
    // the host. The rest as Playwright's docs run its image.
    const options = ["--network", "host", "--init", "--ipc", "host", "--user", "pwuser"];
    // The references are of amd64: arm64 renders other pixels.
    options.push("--platform", "linux/amd64", "--workdir", "/home/pwuser");
    // `--unsafe` lets Vitest pass Chromium its arguments.
    const command = ["node", "playwright-core/cli.js", "run-server", "--unsafe"];
    command.push("--port", String(port), "--host", "127.0.0.1");
    docker("create", "--name", container, ...options, image, ...command);
    // A copy and not a mount: the container outlives a run, and maybe the project.
    docker("cp", core, `${container}:/home/pwuser/playwright-core`);
    docker("start", container);
  }
  const deadline = Date.now() + 60_000;
  while (!(await answers()) || state() !== `${image} true`) {
    // Not running: another server has the port.
    if (Date.now() > deadline || state() !== `${image} true`) {
      throw new Error(
        `No browser on ${endpoint}. See \`docker logs ${container}\`. Docker Desktop needs host ` +
          `networking: Settings, Resources, Network.`,
      );
    }
    await sleep(100);
  }
}
