import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { captureCommand, runCommand } from "../shell.js";
import type { AdapterRunInput } from "../types.js";
import type { EngineAdapter } from "./base.js";
import { buildDispatchPrompt, filePrompt, summarizeCommand } from "./prompt.js";

const EFFORT_SUFFIX = /-(low|medium|high|xhigh|max)$/;

/**
 * `agy models` slugs bake the effort in (`gemini-4-hydrogen-xhigh`), and a
 * suffixed slug only accepts its own effort level. When the configured
 * effort differs, rewrite the slug suffix instead of passing a conflicting
 * `--effort`; when it matches, the slug already carries it.
 */
export function resolveAntigravityModel(
  model: string | null | undefined,
  effort: string | null | undefined,
): { model: string | null; effort: string | null } {
  if (!model) return { model: null, effort: effort ?? null };
  const match = model.match(EFFORT_SUFFIX);
  if (!match) return { model, effort: effort ?? null };
  if (!effort || effort === match[1]) return { model, effort: null };
  return { model: model.replace(EFFORT_SUFFIX, `-${effort}`), effort: null };
}

export function buildAntigravityArgs(input: AdapterRunInput, prompt?: string): string[] {
  const { model, effort } = resolveAntigravityModel(
    input.task.engine.model,
    input.task.engine.effort,
  );
  const args = [
    "-p",
    prompt ?? filePrompt(input.dispatchPath),
    "--output-format",
    "stream-json",
    "--mode",
    "accept-edits",
    "--disable-slash-commands",
    // Headless runs cannot answer permission prompts; without this, tool
    // calls are soft-denied while the process still exits 0.
    "--dangerously-skip-permissions",
  ];

  // The terminal sandbox blocks network access. An explicit per-task --net
  // opt-in therefore runs without it; the default stays sandboxed.
  if (!(input.task.network && input.mode === "run")) {
    args.push("--sandbox");
  }
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  return args;
}

type AntigravityResult = {
  conversation_id?: unknown;
  status?: unknown;
  response?: unknown;
  error?: unknown;
  duration_seconds?: unknown;
  num_turns?: unknown;
  usage?: unknown;
  denied_actions?: unknown;
};

export function parseAntigravityStream(text: string): AntigravityResult | null {
  let result: AntigravityResult | null = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const event = JSON.parse(trimmed) as Record<string, unknown>;
      if (event.event === "result" && event.result && typeof event.result === "object") {
        result = event.result as AntigravityResult;
      }
    } catch {
      // Diagnostics can share the stream on some CLI versions; only the
      // terminal result event matters here.
    }
  }
  return result;
}

export function parseAntigravityModels(text: string): string[] {
  const models: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const slug = line.trim().split(/\s+/, 1)[0];
    // `agy models` prints "<slug>  <display name>" per line. Slugs are
    // lowercase kebab-case; anything else is a header or an auth notice.
    if (slug && /^[a-z0-9]+(?:[-.][a-z0-9]+)+$/.test(slug)) models.push(slug);
  }
  return [...new Set(models)];
}

export const antigravityAdapter: EngineAdapter = {
  name: "antigravity",
  async run(input) {
    const args = buildAntigravityArgs(input, await buildDispatchPrompt(input));
    const stderrPath = join(dirname(input.stdoutPath), "stderr.log");
    const exitCode = await runCommand("agy", args, {
      cwd: input.workspace,
      stdoutPath: input.stdoutPath,
      stderrPath,
    });

    let metadata: Record<string, unknown> = {
      terminal_sandbox: args.includes("--sandbox"),
    };
    let finalExitCode = exitCode;
    try {
      const result = parseAntigravityStream(await readFile(input.stdoutPath, "utf8"));
      if (result) {
        metadata = {
          ...metadata,
          conversation_id: result.conversation_id ?? null,
          status: result.status ?? null,
          duration_seconds: result.duration_seconds ?? null,
          num_turns: result.num_turns ?? null,
          usage: result.usage ?? null,
          denied_actions: result.denied_actions ?? null,
          ...(typeof result.error === "string" && result.error
            ? { error: result.error }
            : {}),
        };
        if (typeof result.response === "string" && result.response) {
          await writeFile(input.finalPath, result.response, "utf8");
        }
        // Exit 0 is not success on its own: soft-denied tools and non-SUCCESS
        // terminal states must fail the attempt so retry logic engages.
        const denied = Array.isArray(result.denied_actions) && result.denied_actions.length > 0;
        if (finalExitCode === 0 && (result.status !== "SUCCESS" || denied)) {
          finalExitCode = 1;
        }
      } else if (finalExitCode === 0) {
        metadata = { ...metadata, status: null, error: "no result event in agy stream" };
        finalExitCode = 1;
      }
    } catch {
      // A missing stream after a spawn failure (127) keeps the original
      // exit code; the runner reports the missing binary from that.
      if (finalExitCode === 0) finalExitCode = 1;
    }

    return {
      exitCode: finalExitCode,
      command: summarizeCommand("agy", args),
      metadata,
    };
  },
  async listModels() {
    const result = await captureCommand("agy", ["models"], { cwd: process.cwd() });
    if (result.code !== 0) return null;
    const models = parseAntigravityModels(result.stdout);
    return models.length > 0 ? { models, source: "cli" as const } : null;
  },
};
