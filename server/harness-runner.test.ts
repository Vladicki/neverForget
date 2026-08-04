import { afterEach, expect, mock, test } from "bun:test";

const generateMock = mock(async (opts: any) => {
  if (opts.tools) {
    return {
      text: null,
      functionCalls: [{ name: "read_memory", args: { query: "raft" } }],
      tokensIn: 10,
      tokensOut: 1,
    };
  }
  return {
    text: "Raft uses leader election [11111111-1111-1111-1111-111111111111].",
    functionCalls: [],
    tokensIn: 10,
    tokensOut: 10,
  };
});
const execMock = mock(async (_name: string, _args: Record<string, any>, retrieved: Set<string>) => {
  retrieved.add("11111111-1111-1111-1111-111111111111");
  return {
    ok: true,
    name: "read_memory",
    resultIds: ["11111111-1111-1111-1111-111111111111"],
    response: { results: [{ chunk_id: "11111111-1111-1111-1111-111111111111", text: "Raft uses leader election." }] },
  };
});

async function installDeps() {
  const { setHarnessRunnerDepsForTest } = await import("./src/harness/runner.ts");
  setHarnessRunnerDepsForTest({
    model: "test-model",
    generate: generateMock as any,
    harnessToolDecls: [{ name: "read_memory", description: "read", parameters: { type: "object" } }],
    execHarnessInstrument: execMock as any,
  });
}

afterEach(async () => {
  const { setHarnessRunnerDepsForTest } = await import("./src/harness/runner.ts");
  setHarnessRunnerDepsForTest({});
  generateMock.mockClear();
  execMock.mockClear();
});

test("runHarness executes an instrument then emits cited answer and done", async () => {
  await installDeps();
  const { runHarness } = await import("./src/harness/runner.ts");

  const events = [];
  for await (const event of runHarness("tell me about raft", "test")) events.push(event);

  expect(events.some((e: any) => e.type === "step" && e.instrument === "read_memory")).toBe(true);
  const toolResult = events.find((e: any) => e.type === "tool_result") as any;
  expect(toolResult).toMatchObject({
    type: "tool_result",
    instrument: "read_memory",
    ok: true,
    resultIds: ["11111111-1111-1111-1111-111111111111"],
  });
  expect(toolResult.response.results[0].text).toBe("Raft uses leader election.");
  const answer = events.find((e: any) => e.type === "answer") as any;
  expect(answer.cited).toEqual(["11111111-1111-1111-1111-111111111111"]);
  expect(events.at(-1)).toMatchObject({ type: "done", model: "test-model" });
});

test("runHarness fills read_memory query from the user request when model omits it", async () => {
  await installDeps();
  generateMock.mockImplementationOnce(async () => ({
    text: null,
    functionCalls: [{ name: "read_memory", args: {} }],
    tokensIn: 10,
    tokensOut: 1,
  }));
  const { runHarness } = await import("./src/harness/runner.ts");

  const events = [];
  for await (const event of runHarness("last saved videos", "test")) events.push(event);

  const step = events.find((e: any) => e.type === "step") as any;
  expect(step.args).toEqual({ query: "last saved videos" });
  expect(execMock.mock.calls[0][1]).toEqual({ query: "last saved videos" });
});

test("runHarness emits error when model throws", async () => {
  await installDeps();
  generateMock.mockImplementationOnce(async () => {
    throw new Error("model down");
  });
  const { runHarness } = await import("./src/harness/runner.ts");

  const events = [];
  for await (const event of runHarness("raft", "test")) events.push(event);

  expect(events.at(-1)).toEqual({ type: "error", message: "model down" });
});
