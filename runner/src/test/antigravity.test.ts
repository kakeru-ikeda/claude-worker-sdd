import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  buildAntigravityArgs,
  parseAntigravityModels,
  parseAntigravityStream,
  resolveAntigravityModel,
} from "../adapters/antigravity.js";
import { parseEngine } from "../engines.js";
import type { AdapterRunInput } from "../types.js";

function input(overrides: Partial<AdapterRunInput> = {}): AdapterRunInput {
  return {
    workspace: "/tmp/workspace",
    taskDir: "/tmp/workspace/.sdd/task-001",
    dispatchPath: "/tmp/workspace/.sdd/task-001/dispatch.yaml",
    stdoutPath: "/tmp/workspace/.sdd/task-001/attempts/001/stdout.jsonl",
    finalPath: "/tmp/workspace/.sdd/task-001/attempts/001/final.md",
    mode: "run",
    task: {
      id: "TASK-001",
      title: "test",
      agent: "executor",
      engine: { name: "antigravity", model: "gemini-4-hydrogen-xhigh", effort: "xhigh" },
      acceptance: [],
    },
    ...overrides,
  };
}

test("builds a sandboxed headless agy invocation", () => {
  const args = buildAntigravityArgs(input());
  assert.deepEqual(args.slice(0, 2), [
    "-p",
    "Read /tmp/workspace/.sdd/task-001/dispatch.yaml and execute it completely. Write the required YAML output file before finishing.",
  ]);
  assert.ok(args.includes("--output-format"));
  assert.ok(args.includes("stream-json"));
  assert.ok(args.includes("--sandbox"));
  assert.ok(args.includes("--dangerously-skip-permissions"));
  assert.ok(args.includes("--disable-slash-commands"));
  // The slug already carries xhigh; a duplicate --effort would conflict.
  assert.ok(!args.includes("--effort"));
  assert.equal(args[args.indexOf("--model") + 1], "gemini-4-hydrogen-xhigh");
});

test("network opt-in drops the terminal sandbox", () => {
  const base = input();
  const args = buildAntigravityArgs({
    ...base,
    task: { ...base.task, network: true },
  });
  assert.ok(!args.includes("--sandbox"));
});

test("rewrites the effort suffix instead of passing a conflicting effort", () => {
  assert.deepEqual(resolveAntigravityModel("gemini-4-hydrogen-medium", "xhigh"), {
    model: "gemini-4-hydrogen-xhigh",
    effort: null,
  });
  assert.deepEqual(resolveAntigravityModel("gemini-pro-orchestrator", "high"), {
    model: "gemini-pro-orchestrator",
    effort: "high",
  });
  assert.deepEqual(resolveAntigravityModel(null, "high"), { model: null, effort: "high" });
});

test("parses the terminal result event and denied actions", () => {
  const stream = [
    JSON.stringify({ event: "init", init: { cwd: "/tmp" } }),
    "diagnostic noise",
    JSON.stringify({
      event: "result",
      result: {
        conversation_id: "abc",
        status: "SUCCESS",
        response: "done\n",
        usage: { total_tokens: 42 },
        denied_actions: [{ tool: "run_command" }],
      },
    }),
  ].join("\n");
  const result = parseAntigravityStream(stream);
  assert.equal(result?.status, "SUCCESS");
  assert.deepEqual(result?.denied_actions, [{ tool: "run_command" }]);
  assert.equal(parseAntigravityStream("no json here"), null);
});

test("parses agy models output into slugs", () => {
  const text = [
    "gemini-4-neon-xhigh           Gemini 4 Neon (XHigh)",
    "gemini-4-hydrogen-medium      Gemini 4 Hydrogen (Medium)",
    "Please sign in to view available models",
    "",
  ].join("\n");
  assert.deepEqual(parseAntigravityModels(text), [
    "gemini-4-neon-xhigh",
    "gemini-4-hydrogen-medium",
  ]);
});

test("legacy gemini engine name resolves to antigravity", () => {
  assert.equal(parseEngine("gemini"), "antigravity");
  assert.equal(parseEngine("antigravity"), "antigravity");
  assert.equal(parseEngine("nope"), undefined);
});
