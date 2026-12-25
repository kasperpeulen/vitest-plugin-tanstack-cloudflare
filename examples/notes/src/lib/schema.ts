import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: integer().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text("password_hash").notNull(),
});

export const sessions = sqliteTable("sessions", {
  token: text().primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
});

export const notes = sqliteTable(
  "notes",
  {
    id: integer().primaryKey(),
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text().notNull(),
    content: text().notNull().default(""),
    favorite: integer({ mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("notes_owner_id_index").on(table.ownerId)],
);

export type User = typeof users.$inferSelect;
export type Note = typeof notes.$inferSelect;
