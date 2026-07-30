import { removeManualTag } from "./user.ts";
import { tagAll } from "./tagger.ts";
import { closePool } from "../db/pool.ts";

async function main() {
  const [itemId, tagName] = process.argv.slice(2);
  if (!itemId || !tagName) throw new Error('usage: bun run tag:remove <item-id> "Electrical"');
  await removeManualTag(itemId, tagName);
  console.log(`removed manual tag: ${tagName} -> ${itemId}`);
  const r = await tagAll();
  console.log(`retagged ${r.tagged}/${r.items} non-sensitive items`);
}

main()
  .then(() => closePool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
