// CLI: recompute embedding tags for the whole corpus and print a summary.
import { tagAll } from "./tagger.ts";
import { q, closePool } from "../db/pool.ts";

async function main() {
  const includeSensitive = process.argv.includes("--include-sensitive");
  const { items, tagged } = await tagAll({ includeSensitive });
  console.log(`tagged ${tagged}/${items} items\n`);

  const rows = await q<{ title: string; tags: string }>(
    `SELECT i.title,
            string_agg(t.tag || ' [' || t.source || '] (' || round(t.score::numeric, 2) || ')', ', '
                       ORDER BY CASE WHEN t.source='user-manual' THEN 0 WHEN t.source='user-auto' THEN 1 WHEN t.source='discovered-auto' THEN 2 ELSE 3 END, t.score DESC) AS tags
     FROM items i JOIN item_tags t ON t.item_id = i.id
     GROUP BY i.id, i.title ORDER BY i.title`,
  );
  for (const r of rows) console.log(`• ${r.title.slice(0, 48).padEnd(48)}  ${r.tags}`);

  const cloud = await q<{ tag: string; n: number }>(
    `SELECT tag, count(*) n FROM item_tags GROUP BY tag ORDER BY n DESC, tag`,
  );
  console.log(`\ntag cloud: ${cloud.map((c) => `${c.tag}×${c.n}`).join("  ")}`);
}

main()
  .then(() => closePool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
