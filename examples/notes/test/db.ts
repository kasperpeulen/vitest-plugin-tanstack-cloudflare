import { asc, eq, inArray } from "drizzle-orm";
import { hashPassword } from "#lib/password.ts";
import { notes, sessions, users, type User } from "#lib/schema.ts";
import { db } from "#test/database.ts";
import type { Person } from "./people.ts";

// For the tests of both runners: the app's own `db` for Vitest, whose tests run
// next to the Worker, and the Worker's database over HTTP for Playwright, whose
// tests run in Node.js (`#test/database.ts` in package.json).
// Each Vitest test starts with an empty database. Playwright's share one.

/** A user with this password, as after signing up. */
export async function createUser(person: Person): Promise<User> {
  const [user] = await db
    .insert(users)
    .values({
      name: person.name,
      email: person.email,
      passwordHash: await hashPassword(person.password),
    })
    .returning();
  return user!;
}

/** A session of the user, as after signing in: the value of its cookie. */
export async function createSession(userId: number): Promise<string> {
  const token = crypto.randomUUID();
  await db.insert(sessions).values({ token, userId });
  return token;
}

type NewNote = { title: string; content?: string; favorite?: boolean };

/** Notes of the user, in this order: the last is the newest. */
export function seedNotes(ownerId: number, list: NewNote[]) {
  return db
    .insert(notes)
    .values(list.map((note) => ({ ownerId, ...note })))
    .returning();
}

/** The notes of these users in the database, in order. */
export function storedNotes(ownerId: number, ...others: number[]) {
  return db
    .select({ title: notes.title, content: notes.content, favorite: notes.favorite })
    .from(notes)
    .where(inArray(notes.ownerId, [ownerId, ...others]))
    .orderBy(asc(notes.id));
}

export async function storedUser(email: string) {
  const [user] = await db.select().from(users).where(eq(users.email, email));
  return user;
}

export async function sessionCount(userId: number): Promise<number> {
  return (await db.select().from(sessions).where(eq(sessions.userId, userId))).length;
}
