import fs from "node:fs";
import path from "node:path";
import { parseAstAsync, type Plugin } from "vite";
import { APP } from "./environments.ts";

// Vite adds an import of its client, `/@vite/client`, to a module that uses
// `import.meta.hot`, to CSS, and to a module with a dynamic import it cannot
// analyse.
//
// The page's client finds the dev server by the URL it was loaded from. A copy
// that a module runner evaluates has a file URL, so it falls back to the port
// Vite wrote into it before the server listened: the configured one. When that
// port was taken, say by another Vitest run, that is the other run's server,
// which refuses the copy. Vite's client reports that with `console.error`, and
// reloads the page when a replaced `WebSocket` (MSW's) first reported `open`.
//
// So the app's browser code gets the page's client.

/** The page's own instance of Vite's client. */
const VITE_CLIENT = "virtual:tanstack-cloudflare/vite-client";
/** Where the page keeps it for its module runners, see src/page/modules.ts. */
const pageClient = "globalThis.__tanstack_cloudflare_vite_client__";

export function viteClient(): Plugin {
  let clientFile: string | undefined;
  return {
    name: "tanstack-cloudflare:vite-client",
    enforce: "pre",
    resolveId(source) {
      if (source === VITE_CLIENT) return `\0${VITE_CLIENT}`;
    },
    async load(id) {
      if (id === `\0${VITE_CLIENT}`) {
        // A build has no client of Vite.
        if (this.environment.mode !== "dev") return "export {};";
        // A static import of the URL that Vite itself writes into modules, so
        // the browser gives the instance it already has. A dynamic import
        // would get a query from Vite, and with it a second instance.
        const url = path.posix.join(this.environment.config.base, "/@vite/client");
        return `export * from ${JSON.stringify(url)};`;
      }

      if (this.environment.mode !== "dev" || this.environment.name !== APP) return;
      clientFile ??= (await this.resolve("/@vite/client"))?.id;
      if (id !== clientFile) return;
      const names = (await parseAstAsync(fs.readFileSync(id, "utf8"))).body.flatMap((node) =>
        node.type === "ExportNamedDeclaration"
          ? node.specifiers.map(({ exported }) => (exported as { name: string }).name)
          : [],
      );
      if (names.length === 0) throw new Error(`Found no exports in Vite's client, ${id}.`);
      return (
        `const client = ${pageClient};\n` +
        `if (!client) throw new Error("vitest-plugin-tanstack-cloudflare: the page has no Vite client to share.");\n` +
        names.map((name) => `export const ${name} = client.${name};`).join("\n")
      );
    },
  };
}
