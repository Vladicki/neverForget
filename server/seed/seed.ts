import { bootstrap } from "../src/bootstrap.ts";
import { ingestItem } from "../src/ingest/ingest.ts";
import { closePool } from "../src/db/pool.ts";
import { seedItems } from "./data.ts";

async function main() {
  await bootstrap();
  let total = 0;
  for (const item of seedItems) {
    const r = await ingestItem(item);
    console.log(`${r.skipped ? "skip" : "ok  "} ${item.title} — ${r.chunks} chunks`);
    total += r.chunks;
  }
  console.log(`seed complete: ${total} chunks across ${seedItems.length} items`);
}

main()
  .then(() => closePool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
