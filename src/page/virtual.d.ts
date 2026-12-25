declare module "virtual:tanstack-cloudflare/options" {
  const options: {
    speedFeatures: import("../plugin/mode.ts").SpeedFeatures;
    bindings: import("../cloudflare/bindings.ts").Bindings;
    migrations: Record<string, string[]>;
  };
  export default options;
}

declare module "virtual:tanstack-cloudflare/public-files" {
  /** The paths of the files of `public/`, which the dev server serves. */
  const files: string[];
  export default files;
}

declare module "virtual:tanstack-cloudflare/main" {
  const main: { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };
  export default main;
}
