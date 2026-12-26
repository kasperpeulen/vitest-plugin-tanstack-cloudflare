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

type LinkOfRoute = Partial<
  Record<"rel" | "href" | "media" | "precedence", string> &
    Record<"disabled" | "onLoad" | "onError", unknown>
>;

const stylesheets = () => document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]');

/**
 * The stylesheets of the page, before it renders, as a browser has those in
 * the `<head>` of the server. React waits for them too, but not when the app
 * renders again meanwhile: then the first page of a test file measures itself
 * without its CSS, where the next ones, which share the stylesheets, have it.
 */
async function loadStylesheets({ state }: AnyRouter): Promise<void> {
  const known = new Set(stylesheets());
  const loading: Promise<unknown>[] = [];
  for (const link of state.matches.flatMap(({ links }) => (links ?? []) as LinkOfRoute[])) {
    const { rel, href, media, precedence = "default", disabled, onLoad, onError } = link ?? {};
    // With one of these React leaves a stylesheet to the app.
    if (rel !== "stylesheet" || !href || (disabled ?? onLoad ?? onError) != null) continue;
    preinit(href, { ...link, as: "style", precedence });
    const added = Array.from(stylesheets()).find((element) => !known.has(element));
    if (!added) continue;
    known.add(added);
    // Which `preinit()` does not take.
    if (media) added.media = media;
    loading.push(
      new Promise((resolve) => {
        added.addEventListener("load", resolve, { once: true });
        added.addEventListener("error", resolve, { once: true });
      }),
    );
  }
  await Promise.all(loading);
}
