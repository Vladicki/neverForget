import { discoverTags } from "./discover.ts";
import { tagAll } from "./tagger.ts";
import { closePool } from "../db/pool.ts";

async function main() {
  const tags = await discoverTags();
  console.log(`discovered ${tags.length} corpus tags`);
  for (const tag of tags) {
    console.log(`• ${tag.name} (${tag.itemIds.length} items) ${tag.description}`);
  }
  const r = await tagAll();
  console.log(`retagged ${r.tagged}/${r.items} non-sensitive items`);
}

main()
  .then(() => closePool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
