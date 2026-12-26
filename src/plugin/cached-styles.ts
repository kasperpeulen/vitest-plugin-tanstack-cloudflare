import type { Plugin } from "vite";

/**
 * Every page load asks for the stylesheets of the page, as in a browser. In a
 * run without watching they do not change, so the browser may keep them,
 * where Vite has it ask each time whether they did.
 */
export function cachedStyles(): Plugin {
  return {
    name: "tanstack-cloudflare:cached-styles",
    configureServer(server) {
      // As Vitest has it in `vitest run`.
      if (server.config.server.watch !== null) return;
      server.middlewares.use((request, response, next) => {
        if (request.headers["sec-fetch-dest"] === "style") {
          const { setHeader } = response;
          response.setHeader = (name, value) =>
            setHeader.call(response, name, value === "no-cache" ? "max-age=3600" : value);
        }
        next();
      });
    },
  };
}
