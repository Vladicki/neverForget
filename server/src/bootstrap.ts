// One-shot infra bootstrap: migrate PG, ensure Qdrant collection + Garage bucket.
import { migrate } from "./db/migrate.ts";
import { ensureCollection } from "./store/qdrant.ts";
import { ensureBucket } from "./store/garage.ts";
import { closePool } from "./db/pool.ts";

export async function bootstrap(): Promise<void> {
  await migrate();
  await ensureCollection();
  await ensureBucket();
  console.log("bootstrap complete");
}

if (import.meta.main) {
  bootstrap()
    .then(() => closePool())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
