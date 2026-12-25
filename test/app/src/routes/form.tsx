import { createFileRoute } from "@tanstack/react-router";

// Forms and links that no router handles: the browser loads another page.
export const Route = createFileRoute("/form")({
  component: () => (
    <main>
      <h1>Form</h1>
      <form method="post" action="/api/echo">
        <label>
          Name <input name="name" />
        </label>
        <button name="by" value="button">
          Send
        </button>
      </form>
      <a href="/styled">Hard link</a>
      <button onClick={() => location.assign("/api/leave")}>Leave</button>
    </main>
  ),
});
