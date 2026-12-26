import { expect, test } from "vitest";
import { resolveSpeedFeatures } from "../../src/plugin/mode.ts";

const isFast = (...of: Parameters<typeof resolveSpeedFeatures>) =>
  resolveSpeedFeatures(...of).keepApp;

test("TANSTACK_CLOUDFLARE_MODE wins from the mode of the config", () => {
  expect(isFast({ mode: "fast" }, { TANSTACK_CLOUDFLARE_MODE: "fidelity" })).toBe(false);
  expect(isFast({ mode: "fidelity" }, { TANSTACK_CLOUDFLARE_MODE: "fast" })).toBe(true);
  expect(isFast({}, { TANSTACK_CLOUDFLARE_MODE: "fast" })).toBe(true);
});

test("without it, or with an empty one, the mode is that of the config, else fidelity", () => {
  expect(isFast({ mode: "fast" }, {})).toBe(true);
  expect(isFast({ mode: "fast" }, { TANSTACK_CLOUDFLARE_MODE: "" })).toBe(true);
  expect(isFast({}, {})).toBe(false);
});

test("a mode that does not exist is an error", () => {
  expect(() => isFast({ mode: "fast" }, { TANSTACK_CLOUDFLARE_MODE: "fidelty" })).toThrow(
    'the mode is "fidelity" or "fast", not "fidelty"',
  );
});
