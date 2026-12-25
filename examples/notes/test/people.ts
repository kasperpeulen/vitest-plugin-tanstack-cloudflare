// The people of the tests of both runners.

export type Person = { name: string; email: string; password: string };

export const ada: Person = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  password: "correct horse",
};
export const grace: Person = {
  name: "Grace Hopper",
  email: "grace@example.com",
  password: "battery staple",
};

/**
 * For Playwright, whose tests share one database: the person with an email of
 * their own, `ada+<a UUID>@example.com`.
 */
export function person(base: Person): Person {
  const [local, domain] = base.email.split("@");
  return { ...base, email: `${local}+${crypto.randomUUID()}@${domain}` };
}
