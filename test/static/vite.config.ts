import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tanstackCloudflare } from "vitest-plugin-tanstack-cloudflare";
import { defineConfig, type UserConfig } from "vite";

const root = fileURLToPath(new URL("../app", import.meta.url));

const input = [`${root}/story.html`, `${root}/component.html`];

/** The story of the test app as files, which `vite build` writes. */
const own: UserConfig = {
  build: { emptyOutDir: true, rolldownOptions: { input } },
};

// As Turbobook builds its stories: in an environment of its own, in a directory
// that it empties once the build is under way.
const ofHost: UserConfig = {
  environments: {
    stories: {
      consumer: "client",
      build: {
        emptyOutDir: false,
        assetsDir: "of-host",
        rolldownOptions: { input },
      },
    },
  },
  builder: {
    async buildApp({ config, environments, build }) {
      await rm(config.build.outDir, { recursive: true, force: true });
      await build(environments.stories!);
    },
  },
};

export default defineConfig(({ mode }) => {
  const outDir = `${root}/node_modules/.static/${mode}`;
  const host = mode === "host" ? ofHost : own;
  return {
    ...host,
    root,
    logLevel: "warn",
    // Not that of the tests with Vitest, which have other plugins.
    cacheDir: `node_modules/.vite-${mode}`,
    build: { ...host.build, outDir },
    plugins: [
      tanstackCloudflare({
        main: "src/server.ts",
        d1: { DB: { migrations: fileURLToPath(new URL("../app/migrations", import.meta.url)) } },
        r2: ["MEDIA"],
        durableObjects: { ROOM: "Room" },
        workflows: { ORDER: "OrderFlow" },
        ...(mode === "host" && { serverEnvironment: "stories" }),
      }),
    ],
  };
});
