import type { AnyRouter } from "@tanstack/react-router";
import { hydrate as startsHydrate } from "@tanstack/router-core/ssr/client";
import { registry } from "../page/registry.ts";

// What `hydrateStart()` of Start's client imports in place of the router's
// `hydrate()`. Start sets the app up as always; in a page without HTML of the
// server there is nothing to hydrate, so the router loads the page itself.
export async function hydrate(router: AnyRouter): Promise<void> {
  if (registry.page?.hydrates !== false) return startsHydrate(router);
  router.ssr = { manifest: { routes: {} } };
  await router.load();
}
