import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "../db/schema";

export const loginLinks = pgTable("login_links", {
  digest: text().primaryKey(),
  email: text().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
}, (table) => [index("login_links_email_created").on(table.email, table.createdAt)]);

export const sessions = pgTable("sessions", {
  digest: text().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

// Separate from sign-in links: an invitation can only set an initial contractor password.
export const employeeInvitations = pgTable("employee_invitations", {
  employeeId: uuid("employee_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  digest: text().notNull().unique(),
  email: text().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
