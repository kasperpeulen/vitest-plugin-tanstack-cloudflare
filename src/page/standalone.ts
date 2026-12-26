import "./platform.ts";
import options from "virtual:tanstack-cloudflare/options";
import * as main from "virtual:tanstack-cloudflare/main";
import { restoreBindings } from "../cloudflare/workers.ts";
import { fetchAppAhead } from "./browser-code.ts";
import { keepDates } from "./dates.ts";
import { answerElements } from "./element-requests.ts";
import { registry } from "./registry.ts";
import { setWorker } from "./server.ts";

// What setup.ts is for a test file, for a page without Vitest: import it before
// anything else of the page. Without an `import()`: in a build that can ask for
// the very chunk that waits here, and neither would ever go on.

registry.speedFeatures = options.speedFeatures;
keepDates();
void fetchAppAhead();
setWorker(main);
restoreBindings();
await answerElements();
