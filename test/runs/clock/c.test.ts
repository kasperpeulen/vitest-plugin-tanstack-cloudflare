import { expect, test } from "vitest";

test("c has the hooks of the setup files", ({ task }) => {
  expect(new Date().getFullYear()).toBe(2027);
  expect(task.meta.hook).toBe(true);
  // The plugin's: every test has cookies of its own.
  expect(document.cookie).toBe("");
  document.cookie = "seen=1";
});
