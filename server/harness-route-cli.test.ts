import { expect, mock, test } from "bun:test";

async function* fakeRunHarness() {
  yield { type: "status", text: "starting" };
  yield { type: "answer", answer: "done", cited: [], invalid: [] };
  yield { type: "done", ms: 1, steps: 0, model: "test" };
}

mock.module("./src/harness/runner.ts", () => ({ runHarness: fakeRunHarness }));

test("handleHarnessRun requires query", async () => {
  const { handleHarnessRun } = await import("./src/harness/route.ts");

  const res = await handleHarnessRun(new Request("http://local/v1/harness/run", { method: "POST", body: "{}" }));

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "query required" });
});

test("handleHarnessRun streams SSE events", async () => {
  const { handleHarnessRun } = await import("./src/harness/route.ts");

  const res = await handleHarnessRun(
    new Request("http://local/v1/harness/run", {
      method: "POST",
      body: JSON.stringify({ query: "raft", surface: "test" }),
    }),
  );

  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const text = await res.text();
  expect(text).toContain('"type":"answer"');
  expect(text).toContain('"type":"done"');
});

test("parseHarnessCliArgs joins query args", async () => {
  const { parseHarnessCliArgs } = await import("./src/harness/cli.ts");

  expect(parseHarnessCliArgs(["bun", "cli", "hello", "memory"])).toBe("hello memory");
});

test("parseHarnessCliArgs returns null when query missing", async () => {
  const { parseHarnessCliArgs } = await import("./src/harness/cli.ts");

  expect(parseHarnessCliArgs(["bun", "cli"])).toBeNull();
});
