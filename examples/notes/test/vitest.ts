import { page } from "vitest-plugin-tanstack-cloudflare/test";
import { expect, test as base } from "vitest";
import { ada, grace, type Person } from "./people.ts";

export { signedIn } from "./sign-in.ts";

/** Vitest's `test` with `people`: Ada and Grace, as the tests of Playwright have it. */
export const test = base.extend<{ people: { ada: Person; grace: Person } }>({
  people: async ({}, use) => {
    await use({ ada, grace });
  },
});

/** The titles of the list of notes, in order. */
export async function expectTitles(titles: string[]): Promise<void> {
  const links = page.getByRole("list", { name: "Notes" }).getByRole("link");
  await expect.poll(() => links.elements().map((link) => link.textContent)).toEqual(titles);
}
