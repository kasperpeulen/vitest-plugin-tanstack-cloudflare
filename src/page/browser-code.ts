import { CLIENT, ENTRY } from "./browser-entries.ts";
import { fetchModulesAhead } from "./modules.ts";

/** Fetches the app's browser code for the first page, which would wait for it. */
export async function fetchAppAhead(): Promise<void> {
  await Promise.all([CLIENT, ENTRY].map(fetchModulesAhead));
}
