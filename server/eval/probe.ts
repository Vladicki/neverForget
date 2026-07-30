// Direct in-process agent probe (no HTTP server needed). Usage:
//   bun run server/eval/probe.ts "your question"
import { runAgent } from "../src/agent/loop.ts";
import { closePool } from "../src/db/pool.ts";

const query = process.argv[2] ?? "What did that Raft video say about split brain?";

for await (const ev of runAgent(query)) {
  if (ev.type === "status") console.log("  ..", ev.text);
  else if (ev.type === "answer") {
    console.log("ANSWER:", ev.answer);
    console.log("CITED:", ev.cited.length, "INVALID:", ev.invalid);
  } else if (ev.type === "done") console.log("DONE:", ev.ms, "ms", ev.steps, "steps");
  else if (ev.type === "error") console.log("ERROR:", ev.message.slice(0, 160));
}
await closePool();
