import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { and, count, desc, eq, like, not, or } from "drizzle-orm";
import { requireUser } from "./auth.server.ts";
import { db } from "./db.server.ts";
import { notes } from "./schema.ts";
import { field, formData, noteErrors, type FormState } from "./validation.ts";

const countNotes = async (ownerId: number) =>
  (await db.select({ count: count() }).from(notes).where(eq(notes.ownerId, ownerId)))[0]!.count;

/** The notes of the user, favorites first, then the newest; matching `query` if given. */
export const listNotes = createServerFn()
  .validator((query: string) => query)
  .handler(async ({ data: query }) => {
    const user = await requireUser();
    const mine = eq(notes.ownerId, user.id);
    const matches = or(like(notes.title, `%${query}%`), like(notes.content, `%${query}%`));
    const [list, total] = await Promise.all([
      db
        .select()
        .from(notes)
        .where(query ? and(mine, matches) : mine)
        .orderBy(desc(notes.favorite), desc(notes.id)),
      // Without a search the list has every note of the user: its length is the count.
      query ? countNotes(user.id) : undefined,
    ]);
    return { user, notes: list, total: total ?? list.length };
  });

/** A note of the user: another user's note is not found. */
export const getNote = createServerFn()
  .validator((id: number) => id)
  .handler(async ({ data: id }) => {
    const user = await requireUser();
    const [note] = Number.isInteger(id)
      ? await db
          .select()
          .from(notes)
          .where(and(eq(notes.id, id), eq(notes.ownerId, user.id)))
      : [];
    if (!note) throw notFound();
    return note;
  });

export const getProfile = createServerFn().handler(async () => {
  const user = await requireUser();
  return { user, total: await countNotes(user.id) };
});

/** Creates the note, or saves the one with the `id` of the form. */
export const saveNote = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<FormState> => {
    const user = await requireUser();
    const values = { title: field(data, "title"), content: field(data, "content") };
    const errors = noteErrors(values.title, values.content);
    if (Object.keys(errors).length) return { errors, values };
    if (data.has("id")) {
      const id = Number(data.get("id"));
      await db
        .update(notes)
        .set(values)
        .where(and(eq(notes.id, id), eq(notes.ownerId, user.id)));
      throw redirect({ to: "/notes/$id", params: { id: String(id) }, search: { saved: 1 } });
    }
    const [note] = await db
      .insert(notes)
      .values({ ...values, ownerId: user.id })
      .returning();
    throw redirect({ to: "/notes/$id", params: { id: String(note!.id) }, search: { created: 1 } });
  });

export const toggleFavorite = createServerFn({ method: "POST" })
  .validator((id: number) => id)
  .handler(async ({ data: id }) => {
    const user = await requireUser();
    await db
      .update(notes)
      .set({ favorite: not(notes.favorite) })
      .where(and(eq(notes.id, id), eq(notes.ownerId, user.id)));
  });

export const deleteNote = createServerFn({ method: "POST" })
  .validator((id: number) => id)
  .handler(async ({ data: id }) => {
    const user = await requireUser();
    await db.delete(notes).where(and(eq(notes.id, id), eq(notes.ownerId, user.id)));
    throw redirect({ to: "/notes", search: { deleted: 1 } });
  });
