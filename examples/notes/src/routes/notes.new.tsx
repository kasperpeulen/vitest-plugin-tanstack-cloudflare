import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { NoteForm } from "#components/note-form.tsx";

export const Route = createFileRoute("/notes/new")({
  beforeLoad: ({ context }) => {
    if (!context.user) throw redirect({ to: "/sign-in" });
  },
  component: () => (
    <>
      <h1>New note</h1>
      <NoteForm submitLabel="Create note" />
      <Link to="/notes">Cancel</Link>
    </>
  ),
});
