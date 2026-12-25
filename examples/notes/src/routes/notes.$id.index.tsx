import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { deleteNote, getNote, toggleFavorite } from "#lib/notes.functions.ts";

export const Route = createFileRoute("/notes/$id/")({
  validateSearch: ({ created, saved }): { created?: 1; saved?: 1 } => ({
    ...(!!created && { created: 1 }),
    ...(!!saved && { saved: 1 }),
  }),
  loader: ({ params }) => getNote({ data: Number(params.id) }),
  component: NotePage,
});

function NotePage() {
  const note = Route.useLoaderData();
  const { created, saved } = Route.useSearch();
  const router = useRouter();
  const remove = useServerFn(deleteNote);
  return (
    <>
      {created && <output>Note created.</output>}
      {saved && <output>Note saved.</output>}
      <h1>{note.title}</h1>
      {note.content ? <p>{note.content}</p> : <p>No content yet.</p>}
      <form
        action={async () => {
          await toggleFavorite({ data: note.id });
          await router.invalidate();
        }}
      >
        <button type="submit" aria-pressed={note.favorite}>
          {note.favorite ? "Unfavorite" : "Favorite"}
        </button>
      </form>
      <form action={() => remove({ data: note.id })}>
        <button type="submit">Delete</button>
      </form>
      <Link to="/notes/$id/edit" params={{ id: String(note.id) }}>
        Edit
      </Link>{" "}
      <Link to="/notes">All notes</Link>
    </>
  );
}
