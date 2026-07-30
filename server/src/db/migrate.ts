// Tiny migration runner: applies server/migrations/*.sql in order, tracked in _migrations.
import { readdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { pool, q, closePool } from "./pool.ts";

const migDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");

export async function migrate(): Promise<void> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())`,
  );
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await q<{ name: string }>(`SELECT name FROM _migrations`)).map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(join(migDir, f), "utf8");
    console.log(`applying migration ${f}`);
    await pool.query("BEGIN");
    try {
      await pool.query(sql);
      await pool.query(`INSERT INTO _migrations(name) VALUES ($1)`, [f]);
      await pool.query("COMMIT");
    } catch (e) {
      await pool.query("ROLLBACK");
      throw e;
    }
  }
  console.log("migrations up to date");
}

if (import.meta.main) {
  migrate()
    .then(() => closePool())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
