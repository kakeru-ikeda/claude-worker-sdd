import { existsSync } from "node:fs";
import { join } from "node:path";
import { assetPath, userConfigPath as defaultUserConfigPath } from "./paths.js";
import { readYaml, writeYaml } from "./fsutil.js";
import { parseEnabledEngines, parseEngine } from "./engines.js";
import type { AgentName, EngineName } from "./types.js";

export interface AgentModelConfig {
  engine?: EngineName;
  model?: string;
  effort?: string;
}

export interface SddConfig {
  adapters?: { enabled?: string[] };
  agents?: Partial<Record<AgentName, AgentModelConfig>>;
  planner?: { model?: string };
  ready?: { engine: string; checked_at: string } | null;
}

export interface EffectiveEngine {
  engine: EngineName;
  model: string | null;
  effort: string | null;
  source: {
    engine: string;
    model: string;
    effort: string;
  };
}

export interface ShippedAgentDefaults {
  default_model?: Record<string, string>;
  default_effort?: Record<string, string>;
}

export interface ShippedAdapterMeta {
  name?: string;
  status?: string;
  default_runner?: string;
  capabilities?: Record<string, unknown>;
  defaults?: Record<string, unknown>;
  command?: Record<string, unknown>;
  models?: string[];
  models_updated?: string;
  [key: string]: unknown;
}

function asStringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

  const entries = Object.entries(value).filter((entry): entry is [string, string] => {
    return typeof entry[1] === "string";
  });
  return entries.length > 0 ? Object.fromEntries(entries) : {};
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

async function readOptionalYaml(path: string): Promise<Record<string, unknown>> {
  if (!existsSync(path)) return {};
  return asObject(await readYaml<unknown>(path));
}

export async function loadShippedAgentDefaults(
  agent: AgentName,
): Promise<ShippedAgentDefaults> {
  const document = await readOptionalYaml(assetPath("sdd", "agents", `${agent}.yaml`));
  const defaults: ShippedAgentDefaults = {};
  const defaultModel = asStringMap(document.default_model);
  const defaultEffort = asStringMap(document.default_effort);

  if (defaultModel !== undefined) defaults.default_model = defaultModel;
  if (defaultEffort !== undefined) defaults.default_effort = defaultEffort;
  return defaults;
}

export async function loadShippedAdapterMeta(engine: EngineName): Promise<ShippedAdapterMeta> {
  return readOptionalYaml(assetPath("sdd", "adapters", `${engine}.yaml`));
}

export async function loadUserConfig(path = defaultUserConfigPath()): Promise<SddConfig> {
  return (await readOptionalYaml(path)) as SddConfig;
}

export async function saveUserConfig(
  config: SddConfig,
  path = defaultUserConfigPath(),
): Promise<void> {
  await writeYaml(path, config);
}

export async function loadProjectConfig(workspace: string): Promise<SddConfig> {
  return (await readOptionalYaml(join(workspace, ".sdd", "config.yaml"))) as SddConfig;
}

const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function pathParts(path: string): string[] {
  const parts = path.split(".").map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => !part || FORBIDDEN_PATH_KEYS.has(part))) {
    throw new Error(`invalid config path: ${path}`);
  }
  return parts;
}

export function getPath(object: unknown, path: string): unknown {
  return pathParts(path).reduce<unknown>((current, part) => {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[part];
  }, object);
}

export function setPath(object: Record<string, unknown>, path: string, value: unknown): void {
  const parts = pathParts(path);
  let current: Record<string, unknown> = object;
  for (const part of parts.slice(0, -1)) {
    const child = current[part];
    if (!child || typeof child !== "object" || Array.isArray(child)) {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}


function choose<T>(
  candidates: Array<{ value: T | null | undefined; source: string }>,
  fallback: T,
): { value: T; source: string } {
  const candidate = candidates.find((item) => item.value !== undefined && item.value !== null);
  return candidate ? { value: candidate.value as T, source: candidate.source } : { value: fallback, source: "shipped" };
}

export async function resolveEffective(input: {
  workspace: string;
  agent: AgentName;
  cli?: { engine?: EngineName; model?: string };
  task?: { engine?: EngineName; model?: string | null; effort?: string | null };
  attempt?: { engine?: EngineName; model?: string | null };
  userConfigPath?: string;
}): Promise<EffectiveEngine> {
  const [project, user, shipped] = await Promise.all([
    loadProjectConfig(input.workspace),
    loadUserConfig(input.userConfigPath),
    loadShippedAgentDefaults(input.agent),
  ]);
  const projectAgent = project.agents?.[input.agent];
  const userAgent = user.agents?.[input.agent];

  // With no per-agent engine configured, fall back to the first enabled
  // adapter so an antigravity-only setup never resolves to codex.
  const enabledFallback =
    parseEnabledEngines(project.adapters?.enabled)?.[0] ??
    parseEnabledEngines(user.adapters?.enabled)?.[0];
  const engine = choose<EngineName>(
    [
      { value: input.cli?.engine, source: "cli" },
      { value: input.task?.engine, source: "task" },
      { value: input.attempt?.engine, source: "attempt" },
      { value: parseEngine(projectAgent?.engine), source: "project" },
      { value: parseEngine(userAgent?.engine), source: "user" },
      { value: enabledFallback, source: "enabled" },
    ],
    "codex",
  );

  // A model/effort stored beside a different engine must not leak into this
  // dispatch (e.g. a configured GPT model riding along on --engine
  // antigravity). Layers without an engine apply to whichever engine won.
  const forEngine = <T,>(layerEngine: unknown, value: T | null | undefined): T | undefined => {
    const parsed = parseEngine(layerEngine);
    return parsed === undefined || parsed === engine.value ? value ?? undefined : undefined;
  };

  const model = choose<string | null>(
    [
      { value: input.cli?.model, source: "cli" },
      { value: forEngine(input.task?.engine, input.task?.model), source: "task" },
      { value: forEngine(input.attempt?.engine, input.attempt?.model), source: "attempt" },
      { value: forEngine(projectAgent?.engine, projectAgent?.model), source: "project" },
      { value: forEngine(userAgent?.engine, userAgent?.model), source: "user" },
      { value: shipped.default_model?.[engine.value], source: "shipped" },
    ],
    null,
  );

  const effort = choose<string | null>(
    [
      { value: forEngine(input.task?.engine, input.task?.effort), source: "task" },
      { value: forEngine(projectAgent?.engine, projectAgent?.effort), source: "project" },
      { value: forEngine(userAgent?.engine, userAgent?.effort), source: "user" },
      { value: shipped.default_effort?.[engine.value], source: "shipped" },
    ],
    null,
  );

  return {
    engine: engine.value,
    model: model.value,
    effort: engine.value === "opencode" ? null : effort.value,
    source: {
      engine: engine.source,
      model: model.source,
      effort: effort.source,
    },
  };
}
