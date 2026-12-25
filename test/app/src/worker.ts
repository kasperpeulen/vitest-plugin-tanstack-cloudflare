export * from "./worker-exports.ts";

// The Worker of the conformance tests in workerd, which need no app.
export default { fetch: () => new Response("ok") };
