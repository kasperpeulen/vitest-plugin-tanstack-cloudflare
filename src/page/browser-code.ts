import { fetchModulesAhead } from "@kasperpeulen/vitest-plugin-rsc/internal/utils";
import { BROWSER, CLIENT, ENTRY } from "./browser-entries.ts";

/** Fetches the app's browser code for the first page, which would wait for it. */
export async function fetchAppAhead(): Promise<void> {
  await Promise.all([CLIENT, ENTRY].map((id) => fetchModulesAhead(BROWSER, id)));
}
