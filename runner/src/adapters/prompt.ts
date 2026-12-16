import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import type { AdapterRunInput } from "../types.js";

/**
 * Prompts travel as a single argv entry. Windows caps the command line near
 * 32k characters, so inlining stops well short of that and falls back to
 * telling the worker which file to read.
 */
export const MAX_INLINE_PROMPT_CHARS = 24_000;

export function filePrompt(dispatchPath: string): string {
  return `Read ${dispatchPath} and execute it completely. Write the required YAML output file before finishing.`;
}

function referencedFiles(dispatch: unknown): string[] {
  if (!dispatch || typeof dispatch !== "object") return [];
  const record = dispatch as Record<string, unknown>;
  const paths: string[] = [];
  const inputs = record.inputs;
  if (inputs && typeof inputs === "object") {
    for (const value of Object.values(inputs as Record<string, unknown>)) {
      if (typeof value === "string") paths.push(value);
    }
  }
  const instructions = record.instructions;
  if (instructions && typeof instructions === "object") {
    for (const [key, value] of Object.entries(instructions as Record<string, unknown>)) {
      if (key.endsWith("_schema") && typeof value === "string") paths.push(value);
    }
  }
  return [...new Set(paths)];
}

/**
 * Inline the dispatch and everything it points at (task, brief, schema)
 * into the prompt. Every engine re-sends its fixed context per tool step,
 * so the four read round-trips the file-pointer prompt caused cost more
 * than the inlined text itself; the inlined files are uncached exactly
 * once either way and join the conversation cache from the second step.
 */
export async function buildDispatchPrompt(input: AdapterRunInput): Promise<string> {
  let dispatchText: string;
  try {
    dispatchText = await readFile(input.dispatchPath, "utf8");
  } catch {
    return filePrompt(input.dispatchPath);
  }

  const sections = [`--- dispatch: ${input.dispatchPath} ---\n${dispatchText.trimEnd()}`];
  let paths: string[] = [];
  try {
    paths = referencedFiles(parse(dispatchText));
  } catch {
    // A dispatch we cannot parse still inlines as-is; the worker can read
    // whatever else it needs from disk.
  }
  for (const path of paths) {
    try {
      const text = await readFile(path, "utf8");
      sections.push(`--- file: ${path} ---\n${text.trimEnd()}`);
    } catch {
      // Missing inputs stay the worker's problem to report, as before.
    }
  }

  const prompt = [
    "Execute the dispatch below completely. Its contents and every file it",
    "references are inlined here; do not re-read them from disk unless a",
    "section is missing. Write the required YAML output file before finishing.",
    "",
    ...sections,
  ].join("\n");

  return prompt.length <= MAX_INLINE_PROMPT_CHARS ? prompt : filePrompt(input.dispatchPath);
}

/** Command line for status records, with the inlined prompt elided. */
export function summarizeCommand(command: string, args: string[]): string {
  return [
    command,
    ...args.map((arg) => (arg.length > 200 ? `<prompt: ${arg.length} chars>` : arg)),
  ].join(" ");
}
