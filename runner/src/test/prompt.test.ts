import { strict as assert } from "node:assert";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  buildDispatchPrompt,
  filePrompt,
  MAX_INLINE_PROMPT_CHARS,
  summarizeCommand,
} from "../adapters/prompt.js";
import type { AdapterRunInput } from "../types.js";

function input(dispatchPath: string): AdapterRunInput {
  return {
    workspace: "/tmp/workspace",
    taskDir: "/tmp/workspace/.sdd/task-001",
    dispatchPath,
    stdoutPath: "/tmp/workspace/.sdd/task-001/attempts/001/stdout.jsonl",
    finalPath: "/tmp/workspace/.sdd/task-001/attempts/001/final.md",
    mode: "run",
    task: {
      id: "TASK-001",
      title: "test",
      agent: "executor",
      engine: { name: "antigravity", model: "gemini-4-hydrogen-medium", effort: "medium" },
      acceptance: [],
    },
  };
}

async function fixture(brief: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sdd-prompt-"));
  const briefPath = join(dir, "brief.md");
  const schemaPath = join(dir, "report.schema.json");
  const dispatchPath = join(dir, "dispatch.yaml");
  await writeFile(briefPath, brief);
  await writeFile(schemaPath, '{"type":"object"}');
  await writeFile(
    dispatchPath,
    [
      "task_id: TASK-001",
      "inputs:",
      `  brief_file: ${briefPath}`,
      "outputs:",
      `  report_file: ${join(dir, "report.yaml")}`,
      "instructions:",
      `  report_schema: ${schemaPath}`,
      "",
    ].join("\n"),
  );
  return dispatchPath;
}

test("inlines the dispatch, its inputs, and the report schema", async () => {
  const dispatchPath = await fixture("# Brief\nAdd average().\n");
  const prompt = await buildDispatchPrompt(input(dispatchPath));
  assert.match(prompt, /Execute the dispatch below completely/);
  assert.match(prompt, /task_id: TASK-001/);
  assert.match(prompt, /Add average\(\)\./);
  assert.match(prompt, /\{"type":"object"\}/);
  assert.ok(prompt.length <= MAX_INLINE_PROMPT_CHARS);
});

test("falls back to the file pointer when the brief is too large to inline", async () => {
  const dispatchPath = await fixture("x".repeat(MAX_INLINE_PROMPT_CHARS));
  assert.equal(await buildDispatchPrompt(input(dispatchPath)), filePrompt(dispatchPath));
});

test("falls back to the file pointer when the dispatch is missing", async () => {
  const missing = "/tmp/workspace/.sdd/task-001/nope.yaml";
  assert.equal(await buildDispatchPrompt(input(missing)), filePrompt(missing));
});

test("summarizeCommand elides the inlined prompt", () => {
  const summary = summarizeCommand("agy", ["-p", "y".repeat(500), "--sandbox"]);
  assert.equal(summary, "agy -p <prompt: 500 chars> --sandbox");
});
