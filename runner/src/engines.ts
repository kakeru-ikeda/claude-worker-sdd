import type { EngineName } from "./types.js";

export const ENGINE_NAMES: readonly EngineName[] = ["codex", "opencode", "antigravity"];

/**
 * Parse an engine name from CLI flags or stored config. `gemini` was the
 * pre-release stub name for what is now the Antigravity (`agy`) adapter, so
 * old task/config files keep working instead of silently falling back.
 */
export function parseEngine(value: unknown): EngineName | undefined {
  if (value === "gemini") return "antigravity";
  return value === "codex" || value === "opencode" || value === "antigravity"
    ? value
    : undefined;
}

export function engineExecutable(engine: EngineName): string {
  return engine === "antigravity" ? "agy" : engine;
}

export function parseEnabledEngines(value: unknown): EngineName[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const engines = value
    .map((item) => parseEngine(item))
    .filter((item): item is EngineName => item !== undefined);
  return [...new Set(engines)];
}
