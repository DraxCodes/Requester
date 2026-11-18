import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/server/db/schema/index.ts",
  out: "./drizzle",
  dialect: "sqlite",
  strict: true,
  verbose: true,
  dbCredentials: {
    url: process.env.DATABASE_PATH ?? "./data/requester.db",
  },
});