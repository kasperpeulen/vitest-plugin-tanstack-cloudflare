import {
  createRootRouteWithContext,
  HeadContent,
  Link,
  Outlet,
  Scripts,
} from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { getUser, signOut } from "#lib/account.functions.ts";
import type { SessionUser } from "#lib/session-cookie.ts";
import styles from "../styles.css?url";

export const Route = createRootRouteWithContext<{ user: SessionUser | null }>()({
  beforeLoad: async () => ({ user: await getUser() }),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Notes" },
    ],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  shellComponent: ({ children }) => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: Layout,
});

function Layout() {
  const { user } = Route.useRouteContext();
  const signOutFn = useServerFn(signOut);
  return (
    <>
      <header>
        <nav aria-label="Main">
          {user ? (
            <>
              <Link to="/notes">Notes</Link> <Link to="/profile">Profile</Link>{" "}
              <span>Signed in as {user.name}</span>
              <form action={() => signOutFn()}>
                <button type="submit">Sign out</button>
              </form>
            </>
          ) : (
            <>
              <Link to="/sign-in">Sign in</Link> <Link to="/sign-up">Sign up</Link>
            </>
          )}
        </nav>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
