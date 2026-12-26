// The mode of the plugin and its speed features, as `vitestPluginNext()` of
// e2e-stories has them.

/**
 * What a test run gives up for speed. `"fidelity"` gives up nothing: a test
 * sees what a browser shows of the app. `"fast"` turns on every speed feature,
 * for a quick feedback loop. A suite that passes in fast mode is to pass in
 * fidelity mode too: keep CI in fidelity mode.
 */
export type Mode = "fidelity" | "fast";

/** The speed features: each follows `mode`, unless it is set. */
export interface SpeedOptions {
  /**
   * The pages of a test file share the modules of the app's browser code, and
   * start without HTML of the server: the app starts at the url, and its
   * loaders and server functions run on the server as always.
   *
   * Gives up: the server's HTML and its hydration, and a fresh page per test:
   * the state of a module of the app stays from one test to the next. Each
   * page has a router and a React root of its own. A test that asserts on the
   * HTML passes `ssr: true` to `renderServer()`.
   */
  keepApp?: boolean;
  /**
   * `expect.element()` and `expect.poll()` look again on the next change of
   * the document, not after a growing wait. Gives up nothing: on in both modes.
   */
  watchDom?: boolean;
}

export type SpeedFeatures = Required<SpeedOptions>;

export type ModeOptions = SpeedOptions & {
  /** The environment variable `TANSTACK_CLOUDFLARE_MODE` wins from it. Default: `"fidelity"`. */
  mode?: Mode;
};

export function resolveSpeedFeatures(
  options: ModeOptions,
  env: Record<string, string | undefined>,
): SpeedFeatures {
  const mode = env.TANSTACK_CLOUDFLARE_MODE || options.mode || "fidelity";
  if (mode !== "fast" && mode !== "fidelity") {
    throw new Error(
      `vitest-plugin-tanstack-cloudflare: the mode is "fidelity" or "fast", not ${JSON.stringify(mode)}.`,
    );
  }
  return { keepApp: options.keepApp ?? mode === "fast", watchDom: options.watchDom ?? true };
}
