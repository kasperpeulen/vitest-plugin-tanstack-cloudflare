import "../root.css";
import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";

export const Route = createRootRoute({
  notFoundComponent: () => <h1>Not found</h1>,
  component: () => (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <nav>
          <Link to="/">Home</Link> <Link to="/styled">Styled</Link> <Link to="/people">People</Link>
        </nav>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
