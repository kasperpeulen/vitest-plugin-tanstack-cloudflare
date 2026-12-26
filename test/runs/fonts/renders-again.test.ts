import { expect, test } from "vitest";
import { page, renderServer } from "vitest-plugin-tanstack-cloudflare/test";

type Router = { navigate(to: object): Promise<void> };

// React does not wait for a stylesheet anymore when it renders once more meanwhile.
test("a page that renders again while its CSS loads has its font", async () => {
  const opened = renderServer({ url: "/fonts" });
  const again = setInterval(() => {
    const { __TSR_ROUTER__: router } = window as { __TSR_ROUTER__?: Router };
    void router?.navigate({ to: "/fonts", search: { weight: 700 }, replace: true });
  }, 20);
  await opened.finally(() => clearInterval(again));
  await expect.element(page.getByRole("status")).toHaveTextContent("40");
});
