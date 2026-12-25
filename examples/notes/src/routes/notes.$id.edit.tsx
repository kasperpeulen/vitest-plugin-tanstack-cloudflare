import { createFileRoute, Link } from "@tanstack/react-router";
import { NoteForm } from "#components/note-form.tsx";
import { getNote } from "#lib/notes.functions.ts";

export const Route = createFileRoute("/notes/$id/edit")({
  loader: ({ params }) => getNote({ data: Number(params.id) }),
  component: EditNotePage,
});

function EditNotePage() {
  const note = Route.useLoaderData();
  return (
    <>
      <h1>Edit note</h1>
      <NoteForm note={note} submitLabel="Save note" />
      <Link to="/notes/$id" params={{ id: String(note.id) }}>
        Cancel
      </Link>
    </>
  );
}
