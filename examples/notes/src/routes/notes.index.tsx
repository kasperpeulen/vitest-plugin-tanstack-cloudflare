import { createFileRoute, Link } from "@tanstack/react-router";
import { listNotes } from "#lib/notes.functions.ts";

type Search = { q?: string; welcome?: 1; deleted?: 1 };

export const Route = createFileRoute("/notes/")({
  validateSearch: ({ q, welcome, deleted }): Search => ({
    ...(q !== undefined && { q: String(q) }),
    ...(!!welcome && { welcome: 1 }),
    ...(!!deleted && { deleted: 1 }),
  }),
  loaderDeps: ({ search }) => ({ query: search.q?.trim() ?? "" }),
  loader: ({ deps }) => listNotes({ data: deps.query }),
  component: NotesPage,
});

function NotesPage() {
  const { user, notes, total } = Route.useLoaderData();
  const { query } = Route.useLoaderDeps();
  const { welcome, deleted } = Route.useSearch();
  return (
    <>
      {welcome && <output>Welcome, {user.name}!</output>}
      {deleted && <output>Note deleted.</output>}
      <h1>Notes</h1>
      <p>{total === 1 ? "1 note" : `${total} notes`}</p>
      <form action="/notes">
        <label htmlFor="q">Search</label>
        <input id="q" name="q" type="search" defaultValue={query} />
        <button type="submit">Search</button>
      </form>
      {query && (
        <p>{`${notes.length === 1 ? "1 result" : `${notes.length} results`} for “${query}”`}</p>
      )}
      <Link to="/notes/new">New note</Link>
      {notes.length === 0 ? (
        <p>{query ? `No notes match “${query}”.` : "No notes yet"}</p>
      ) : (
        <ul aria-label="Notes">
          {notes.map((note) => (
            <li key={note.id}>
              <Link to="/notes/$id" params={{ id: String(note.id) }}>
                {note.title}
              </Link>
              {note.favorite && <span> ★ Favorite</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
