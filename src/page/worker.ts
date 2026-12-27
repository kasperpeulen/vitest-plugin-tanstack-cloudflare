import { asyncFunctionHooks } from "./async-local-storage.ts";
import { registry } from "./registry.ts";

// The first import of a Web Worker of the app, whose modules the dev server
// compiles as the server's: see server-code.ts of the plugin. A Web Worker has
// a global of its own, so what that code calls is not there. It is code of the
// browser, so it gets the browser's.

registry.Request = Request;
registry.Response = Response;
registry.fetch = (input, init) => globalThis.fetch(input, init);
registry.asyncFunctionHooks = asyncFunctionHooks;
