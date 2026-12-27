import type { InvokeResult } from "./built-modules.ts";
import {
  type CoverageModule,
  coverageModulePath,
  coverageQuery,
  type ModuleAnswer,
} from "./dev-server-protocol.ts";

// Vitest collects V8 coverage of what the browser loads by a URL of the dev
// server. The app's browser code runs through a module runner. So it gets such
// a URL, and the dev server keeps what ran for it: see coverage.ts of the plugin.

const isEnabled = () =>
  !!(globalThis as { __vitest_worker__?: { config?: { coverage?: { enabled?: boolean } } } })
    .__vitest_worker__?.config?.coverage?.enabled;

/** The answer of the dev server for a module, with the URL that Vitest finds its source by. */
export async function withCoverage(answer: InvokeResult & ModuleAnswer): Promise<InvokeResult> {
  if (!isEnabled() || !("result" in answer) || answer.dependency) return answer;
  const { file, code } = answer.result as Partial<CoverageModule>;
  if (typeof code !== "string" || typeof file !== "string") return answer;
  const named = withSourceUrl(code, urlOf(file));
  await record({ file, code: named });
  return { ...answer, result: { ...(answer.result as object), code: named } };
}

function withSourceUrl(code: string, url: string): string {
  const comment = `//# sourceURL=${url}`;
  const existing = /\/\/# sourceURL=[^\n\r]*/;
  return existing.test(code) ? code.replace(existing, () => comment) : `${code}\n${comment}`;
}

// Not with `fetch`, which a test can have replaced.
function record(module: CoverageModule): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", coverageModulePath);
    request.setRequestHeader("content-type", "application/json");
    request.addEventListener("load", () => resolve());
    request.addEventListener("error", () =>
      reject(
        new Error(`vitest-plugin-tanstack-cloudflare: no coverage of ${module.file} was recorded.`),
      ),
    );
    request.send(JSON.stringify(module));
  });
}

function urlOf(file: string): string {
  const path = encodeURI(file).replace(/\?/g, "%3F").replace(/#/g, "%23");
  const url = new URL(`/@fs${path.startsWith("/") ? "" : "/"}${path}`, window.location.origin);
  url.searchParams.set(coverageQuery, "1");
  return url.href;
}
