import { page } from "vitest-plugin-tanstack-cloudflare/test";
import { expect, test as base } from "vitest";
import { ada, grace, person, type Person } from "./people.ts";

export { signedIn } from "./sign-in.ts";

/** Vitest's `test` with `people`: Ada and Grace of this test, for the tests that fill the forms. */
export const test = base.extend<{ people: { ada: Person; grace: Person } }>({
  people: async ({}, use) => {
    await use({ ada: person(ada), grace: person(grace) });
  },
});

/** The titles of the list of notes, in order. */
export async function expectTitles(titles: string[]): Promise<void> {
  const links = page.getByRole("list", { name: "Notes" }).getByRole("link");
  await expect.poll(() => links.elements().map((link) => link.textContent)).toEqual(titles);
}
