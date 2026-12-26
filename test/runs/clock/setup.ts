import { beforeEach, vi } from "vitest";

vi.setSystemTime("2027-01-14");
beforeEach(({ task }) => void (task.meta.hook = true));

declare module "vitest" {
  interface TaskMeta {
    hook?: boolean;
  }
}
