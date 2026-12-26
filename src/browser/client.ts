import ReactDOMClient, { type Root, type RootOptions } from "react-dom/client";
import { recordListeners, type Leftovers } from "../page/leftovers.ts";
import { registry } from "../page/registry.ts";

// In the app's browser code: runs its client entry, Start's own or
// `src/client.tsx`, as a page load does. After client.tsx of e2e-stories.

type InternalRoot = {
  current: { child: unknown };
  pendingLanes: number;
  suspendedLanes: number;
  pingedLanes: number;
};

/** What a page of the app added to the document. */
export type Started = {
  /** Unmounts the app, and takes back what it added. */
  unmount(): void;
  /**
   * Takes back the listeners of React. It adds them to a document once, so
   * they stay for as long as this React does.
   */
  leaveApp(): void;
};

/**
 * Runs the client entry, which `load` imports, and resolves once React has
 * rendered or hydrated the document.
 */
export async function start(load: () => Promise<unknown>, signal: AbortSignal): Promise<Started> {
  signal.throwIfAborted();
  // The entry does not hand out the root it creates.
  let root: Root | undefined;
  let left = false;
  // Neither React nor the router removes what it adds to the document.
  const ofReact: Leftovers[] = [];
  const ofPage = [recordListeners(document)];
  const created = Promise.withResolvers<Root>();
  // What React has no boundary for: then nothing renders, and this would wait forever.
  let starting = true;
  let failed: { error: unknown } | undefined;
  const failing = (options?: RootOptions): RootOptions => ({
    ...options,
    onUncaughtError(error, info) {
      if (starting) failed ??= { error };
      else if (options?.onUncaughtError) options.onUncaughtError(error, info);
      else reportError(error);
    },
  });
  const { hydrateRoot, createRoot } = ReactDOMClient;
  const keepRoot = (target: unknown, create: () => Root): Root => {
    // A page that is left by then is gone, and the document the next one's.
    if (signal.aborted) return { render() {}, unmount() {} };
    ofPage.at(-1)!.stop();
    const recorded = recordListeners(document);
    ofReact.push(recorded);
    try {
      const own = create();
      if (target === document) created.resolve((root = own));
      return own;
    } finally {
      recorded.stop();
      ofPage.push(recordListeners(document));
    }
  };
  ReactDOMClient.createRoot = (target, options) =>
    keepRoot(target, () => createRoot(target, failing(options)));
  ReactDOMClient.hydrateRoot = (target, children, options) =>
    keepRoot(target, () => {
      // A document without HTML of the server has nothing to hydrate.
      if (target === document && registry.page?.hydrates === false) {
        const own = createRoot(document, failing(options));
        own.render(children);
        return own;
      }
      return hydrateRoot(target, children, {
        ...failing(options),
        onRecoverableError(error, info) {
          // Of an app that is left before it has hydrated.
          if (left) return;
          if (options?.onRecoverableError) options.onRecoverableError(error, info);
          else reportError(error);
        },
      });
    });
  const started: Started = {
    unmount() {
      left = true;
      root?.unmount();
      for (const added of ofPage.reverse()) added.remove();
    },
    leaveApp() {
      for (const added of ofReact) added.remove();
    },
  };
  const aborted = Promise.withResolvers<never>();
  signal.addEventListener("abort", () => aborted.reject(signal.reason as Error), { once: true });
  aborted.promise.catch(() => {});
  try {
    await Promise.race([load(), aborted.promise]);
    const root = await Promise.race([created.promise, aborted.promise]);
    await rendered(root, () => signal.aborted || failed !== undefined);
    if (failed) throw failed.error;
    return started;
  } catch (error) {
    started.unmount();
    started.leaveApp();
    throw error;
  } finally {
    starting = false;
    ReactDOMClient.hydrateRoot = hydrateRoot;
    ReactDOMClient.createRoot = createRoot;
  }
}

// Once React has rendered or hydrated the document, and has no work left that
// is not waiting for something. By the lanes of the root, as nothing of
// React's API says so.
async function rendered(root: Root, stopped: () => boolean): Promise<void> {
  const internal = (root as unknown as { _internalRoot: InternalRoot | null })._internalRoot;
  const busy = () => {
    if (!internal) return false;
    // Before its first commit, also while that waits for something.
    if (internal.current.child === null) return true;
    const { pendingLanes, suspendedLanes, pingedLanes } = internal;
    return (pendingLanes & ~(suspendedLanes & ~pingedLanes)) !== 0;
  };
  const { port1, port2 } = new MessageChannel();
  while (busy() && !stopped()) {
    await new Promise<void>((resolve) => {
      port1.onmessage = () => resolve();
      port2.postMessage(undefined);
    });
  }
  port1.close();
}
