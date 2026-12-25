import { redirect } from "@tanstack/react-router";
import { deleteCookie, getCookie, setCookie } from "@tanstack/react-start/server";
import { eq } from "drizzle-orm";
import { db } from "./db.server.ts";
import { sessions, users } from "./schema.ts";
import {
  readUserCookie,
  SESSION_COOKIE,
  sessionCookies,
  USER_COOKIE,
  type SessionUser,
} from "./session-cookie.ts";

const cookieOptions = { httpOnly: true, sameSite: "lax", path: "/" } as const;

/** The signed-in user: from the signed cookie while it is fresh, else from the database. */
export async function currentUser(): Promise<SessionUser | undefined> {
  const token = getCookie(SESSION_COOKIE);
  if (!token) return undefined;
  const fresh = await readUserCookie(getCookie(USER_COOKIE), token);
  if (fresh) return fresh;
  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.token, token));
  return user;
}

/** The signed-in user, or a redirect to sign in. */
export async function requireUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw redirect({ to: "/sign-in" });
  return user;
}

async function setSessionCookies(token: string, user: SessionUser): Promise<void> {
  for (const { name, value, maxAge } of await sessionCookies(token, user)) {
    setCookie(name, value, { ...cookieOptions, maxAge });
  }
}

export async function startSession(user: SessionUser): Promise<void> {
  const token = crypto.randomUUID();
  await db.insert(sessions).values({ token, userId: user.id });
  await setSessionCookies(token, user);
}

/** After a change of the user: their signed cookie is of the old one. */
export async function updateSessionUser(user: SessionUser): Promise<void> {
  await setSessionCookies(getCookie(SESSION_COOKIE)!, user);
}

export async function endSession(): Promise<void> {
  const token = getCookie(SESSION_COOKIE);
  if (token) await db.delete(sessions).where(eq(sessions.token, token));
  deleteCookie(SESSION_COOKIE, { path: "/" });
  deleteCookie(USER_COOKIE, { path: "/" });
}
