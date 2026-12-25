import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import {
  currentUser,
  endSession,
  requireUser,
  startSession,
  updateSessionUser,
} from "./auth.server.ts";
import { db } from "./db.server.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import { users } from "./schema.ts";
import { field, formData, nameError, type FormState } from "./validation.ts";

export const getUser = createServerFn().handler(async () => (await currentUser()) ?? null);

export const signUp = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<FormState> => {
    const values = { name: field(data, "name"), email: field(data, "email").toLowerCase() };
    const password = String(data.get("password") ?? "");
    const errors: Record<string, string> = {};
    const invalidName = nameError(values.name);
    if (invalidName) errors.name = invalidName;
    if (values.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email))
      errors.email = "Enter a valid email address.";
    if (password.length < 8) errors.password = "Password must be at least 8 characters.";
    if (!errors.email) {
      const [taken] = await db.select().from(users).where(eq(users.email, values.email));
      if (taken) errors.email = "An account with this email already exists.";
    }
    if (Object.keys(errors).length) return { errors, values };
    const [user] = await db
      .insert(users)
      .values({ ...values, passwordHash: await hashPassword(password) })
      .returning();
    await startSession(user!);
    throw redirect({ to: "/notes", search: { welcome: 1 } });
  });

export const signIn = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<FormState> => {
    const values = { email: field(data, "email").toLowerCase() };
    const password = String(data.get("password") ?? "");
    const [user] = await db.select().from(users).where(eq(users.email, values.email));
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return { errors: { form: "Invalid email or password." }, values };
    }
    await startSession(user);
    throw redirect({ to: "/notes" });
  });

export const signOut = createServerFn({ method: "POST" }).handler(async () => {
  await endSession();
  throw redirect({ to: "/sign-in", search: { "signed-out": 1 } });
});

export const updateName = createServerFn({ method: "POST" })
  .validator(formData)
  .handler(async ({ data }): Promise<FormState> => {
    const user = await requireUser();
    const values = { name: field(data, "name") };
    const invalidName = nameError(values.name);
    if (invalidName) return { errors: { name: invalidName }, values };
    await db.update(users).set(values).where(eq(users.id, user.id));
    await updateSessionUser({ ...user, ...values });
    throw redirect({ to: "/profile", search: { saved: 1 } });
  });
