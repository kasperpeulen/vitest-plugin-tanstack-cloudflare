import { sessionCookies } from "#lib/session-cookie.ts";
import { createSession, createUser } from "./db.ts";
import { ada } from "./people.ts";

/** Signs a user in: their session, and its cookies as the app's sign-in sets them. */
export async function signedIn(who = ada) {
  const user = await createUser(who);
  for (const { name, value, maxAge } of await sessionCookies(await createSession(user.id), user))
    document.cookie = `${name}=${value}; path=/${maxAge ? `; max-age=${maxAge}` : ""}`;
  return user;
}
