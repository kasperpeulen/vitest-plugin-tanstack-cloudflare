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
}

declare module "virtual:tanstack-cloudflare/main" {
  const main: { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };
  export default main;
}
