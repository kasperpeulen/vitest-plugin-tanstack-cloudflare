import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

// The browser of the screenshots: Chromium in Playwright's own image, in
// Docker. Vitest's global setup starts it, and it stays up for the next run.
// After test/vrt-browser.ts of mealdrop-lfs.

// By digest: the same Chromium, fonts and libraries for as long as it stays.
const version = "1.66.0";
const image = `mcr.microsoft.com/playwright:v${version}-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe`;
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

async function answers(): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
  }
}

export async function setup(): Promise<void> {
  const current = state();
  if (current !== `${image} true`) {
    if (current !== undefined) docker("rm", "--force", container);
    // The page opens the servers of Vitest on 127.0.0.1, so on the network of
    // the host. The rest as Playwright's docs run its image.
    const options = ["--network", "host", "--init", "--ipc", "host", "--user", "pwuser"];
    // The references are of amd64: arm64 renders other pixels.
    options.push("--platform", "linux/amd64", "--workdir", "/home/pwuser");
    const command = ["npx", "--yes", `playwright@${version}`, "run-server"];
    // `--unsafe` lets Vitest pass Chromium its arguments.
    command.push("--port", String(port), "--host", "127.0.0.1", "--unsafe");
    docker("run", "--detach", "--name", container, ...options, image, ...command);
  }
  // Its first start fetches Playwright from npm.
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
