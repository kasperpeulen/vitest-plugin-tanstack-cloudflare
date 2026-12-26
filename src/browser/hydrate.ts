import type { AnyRouter } from "@tanstack/react-router";
import { hydrate as startsHydrate } from "@tanstack/router-core/ssr/client";
import { preinit } from "react-dom";
import { registry } from "../page/registry.ts";

// What `hydrateStart()` of Start's client imports in place of the router's
// `hydrate()`. Start sets the app up as always; in a page without HTML of the
// server there is nothing to hydrate, so the router loads the page itself.
// React renders once this is done.
export async function hydrate(router: AnyRouter): Promise<void> {
  if (registry.page?.hydrates !== false) await startsHydrate(router);
  else {
    router.ssr = { manifest: { routes: {} } };
    await router.load();
    await loadStylesheets(router);
  }
  await registry.loadFonts?.();
}

type LinkOfRoute = { rel?: string; href?: string; media?: string; precedence?: string } | undefined;

const stylesheets = () => document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]');

/**
 * The stylesheets of the page, before it renders, as a browser has those in
 * the `<head>` of the server. React waits for them too, but not when the app
 * renders again meanwhile: then the first page of a test file measures itself
 * without its CSS, where the next ones, which share the stylesheets, have it.
 */
async function loadStylesheets({ state }: AnyRouter): Promise<void> {
  const before = new Set(stylesheets());
  for (const link of state.matches.flatMap(({ links }) => (links ?? []) as LinkOfRoute[])) {
    // Not one with a `media`, which `preinit()` does not take.
    if (link?.rel !== "stylesheet" || !link.href || link.media) continue;
    preinit(link.href, { ...link, as: "style", precedence: link.precedence ?? "default" });
  }
  await Promise.all(
    Array.from(stylesheets())
      .filter((link) => !before.has(link))
      .map(
        (link) =>
          new Promise((resolve) => {
            link.addEventListener("load", resolve, { once: true });
            link.addEventListener("error", resolve, { once: true });
          }),
      ),
  );
}
