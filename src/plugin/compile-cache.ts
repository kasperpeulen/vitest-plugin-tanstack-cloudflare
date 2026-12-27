import module from "node:module";

// Node's cache of the code it compiles, for what a run loads after the config,
// like Playwright: compiling is a third of what loading it costs, at every
// start of Vitest. The `vite` command turns the cache on as it starts, and the
// `vitest` command does not, so it is turned on here, as the config imports
// the plugin. Not with `NODE_DISABLE_COMPILE_CACHE`. Node writes the cache as
// the process exits, which a run in watch mode does not, so it is written
// after a while too, as Vite does.
try {
  module.enableCompileCache();
  setTimeout(() => {
    try {
      module.flushCompileCache();
    } catch {}
  }, 10_000).unref();
} catch {}
