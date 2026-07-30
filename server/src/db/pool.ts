import pg from "pg";
import { config } from "../config.ts";

export const pool = new pg.Pool({ connectionString: config.postgres.url, max: 8 });

export async function q<T = any>(text: string, params: any[] = []): Promise<T[]> {
  const res = await pool.query(text, params);
  return res.rows as T[];
}

export async function closePool(): Promise<void> {
  await pool.end();
}
