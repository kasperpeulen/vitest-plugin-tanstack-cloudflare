import { isAppUrl, leftTheApp } from "./app-requests.ts";
import { enctypeOf, formBody } from "./form-submission.ts";
import { navigate } from "./page.ts";
import type { PageStore } from "./page-store.ts";

type NavigateEvent = Event & {
  navigationType: "push" | "replace" | "reload" | "traverse";
  destination: { url: string; sameDocument: boolean };
  hashChange: boolean;
  formData: FormData | null;
  downloadRequest: string | null;
  sourceElement: Element | null;
};

/**
 * What a navigation does in a browser context of the app, whose store is
 * `from`. The app can leave its page without its router: `location.assign()`,
 * a `<form>` or an `<a>` that React does not handle. For a browser that is a
 * page load. Here it would replace the test with the app, so the page loads
 * as `renderServer()` loads it. After document-loads.ts of e2e-stories.
 */
export function followNavigation(event: Event, from: PageStore): void {
  const { destination, hashChange, formData, downloadRequest, navigationType, sourceElement } =
    event as NavigateEvent;
  if (destination.sameDocument || hashChange || !event.cancelable) return;
  const url = new URL(destination.url);
  // A download of what the document has itself, like a Blob URL, is the browser's.
  if (downloadRequest !== null && /^(blob|data):$/.test(url.protocol)) return;
  event.preventDefault();
  if (!isAppUrl(url)) {
    reportError(leftTheApp(url));
    return;
  }
  // A file of the app that the browser would save shows nothing.
  if (downloadRequest !== null) return;
  const init = formData
    ? { method: "POST", body: formBody(formData, enctypeOf(sourceElement)) }
    : {};
  navigate(url, init, from, navigationType === "push").catch((error: unknown) => {
    // The test, or a navigation after this one, moved on before it was done.
    if (!(error instanceof DOMException && error.name === "AbortError")) reportError(error);
  });
}
