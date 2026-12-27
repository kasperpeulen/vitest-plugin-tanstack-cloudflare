declare module "virtual:tanstack-cloudflare/options" {
  const options: {
    speedFeatures: import("../plugin/mode.ts").SpeedFeatures;
    bindings: import("../cloudflare/bindings.ts").Bindings;
    migrations: Record<string, string[]>;
  };
  export default options;
}

declare module "virtual:tanstack-cloudflare/files" {
  /** The paths of the files of `public/`, which the dev server serves. */
  export const publicFiles: string[];
  /** The directory of the app's sources, from the root. */
  export const sources: string;
  /** Of a static build: the directory of its files, the CSS of the app's entries, and its Service Worker. */
  export const build: { assets: string; styles: string[]; serviceWorker: string } | undefined;
}

declare module "virtual:tanstack-cloudflare/app-build" {
  /** The app's browser code in a static build. With a dev server, `undefined`. */
  const app: import("./built-modules.ts").AppBuild | undefined;
  export default app;
}

/** The page's own instance of Vite's client. */
declare module "virtual:tanstack-cloudflare/vite-client" {
  export const removeStyle: ((id: string) => void) | undefined;
}

declare module "virtual:tanstack-cloudflare/main" {
  const main: { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };
  export default main;
}
