import { closePool } from "../db/pool.ts";
import { rebuildGraphCommunities } from "./store.ts";

if (import.meta.main) {
  rebuildGraphCommunities()
    .then((count) => {
      console.log(`rebuilt ${count} graph communities`);
      return closePool();
    })
    .catch(async (e) => {
      console.error(e);
      await closePool();
      process.exit(1);
    });
}
