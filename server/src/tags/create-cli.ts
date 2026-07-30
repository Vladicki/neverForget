import { createTag } from "./user.ts";
import { tagAll } from "./tagger.ts";
import { closePool } from "../db/pool.ts";

async function main() {
  const [name, ...desc] = process.argv.slice(2);
  if (!name) throw new Error('usage: bun run tag:create "Electrical" [description]');
  const tag = await createTag(name, desc.join(" ") || undefined);
  console.log(`created user tag: ${tag.name} (${tag.normalized_name})`);
  const r = await tagAll();
  console.log(`retagged ${r.tagged}/${r.items} non-sensitive items`);
}

main()
  .then(() => closePool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
