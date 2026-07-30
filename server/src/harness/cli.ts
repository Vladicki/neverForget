import { runHarness } from "./runner.ts";

export function parseHarnessCliArgs(argv: string[]): string | null {
  const query = argv.slice(2).join(" ").trim();
  return query || null;
}

async function main() {
  const query = parseHarnessCliArgs(process.argv);
  if (!query) {
    console.error('Usage: bun run harness -- "question or task"');
    process.exit(1);
  }

  let failed = false;
  for await (const event of runHarness(query, "cli")) {
    if (event.type === "status") console.error(event.text);
    if (event.type === "step") console.error(`instrument: ${event.instrument}`);
    if (event.type === "answer") console.log(event.answer);
    if (event.type === "error") {
      failed = true;
      console.error(event.message);
    }
  }
  if (failed) process.exit(1);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
