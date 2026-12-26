import { fetchModulesAhead } from "@kasperpeulen/vitest-plugin-rsc/internal/utils";

/** The environment of the app's browser code, and its two entries. */
export const BROWSER = "react_client";
export const CLIENT = "/@id/virtual:tanstack-cloudflare/client";
export const ENTRY = "/@id/virtual:tanstack-start-client-entry";

/** Fetches the app's browser code for the first page, which would wait for it. */
export async function fetchAppAhead(): Promise<void> {
  await Promise.all([CLIENT, ENTRY].map((id) => fetchModulesAhead(BROWSER, id)));
}
