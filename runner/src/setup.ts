import { checkbox, confirm, input, select } from "@inquirer/prompts";
import type { AgentName, EngineName } from "./types.js";
import {
  appendClaudeMdTemplate,
  DEFAULT_PLANNER_MODEL,
  installHooks,
  installPlannerAgent,
  installSkills,
  type ClaudeMdInstallMode,
} from "./claude-assets.js";
import {
  loadUserConfig,
  saveUserConfig,
  type SddConfig,
} from "./config.js";
import { claudeUserDir } from "./paths.js";
import { getModelCatalog } from "./models.js";
import { captureCommand, resolveExecutable } from "./shell.js";
import { t, type Lang, type MessageKey } from "./i18n.js";
import { ENGINE_NAMES, engineExecutable, parseEnabledEngines, parseEngine } from "./engines.js";

const AGENTS: readonly AgentName[] = [
  "executor",
  "explorer",
  "operator",
  "test-writer",
  "reviewer",
  "thinker",
];

const DEFAULTS: Record<EngineName, Record<AgentName, { model: string; effort: string | null }>> = {
  codex: {
    executor: { model: "gpt-5.6-luna", effort: "xhigh" },
    explorer: { model: "gpt-5.6-luna", effort: "xhigh" },
    operator: { model: "gpt-5.6-luna", effort: "xhigh" },
    "test-writer": { model: "gpt-5.6-luna", effort: "xhigh" },
    reviewer: { model: "gpt-5.6-sol", effort: "medium" },
    thinker: { model: "gpt-5.6-sol", effort: "medium" },
  },
  antigravity: {
    executor: { model: "gemini-4-hydrogen-medium", effort: "medium" },
    explorer: { model: "gemini-4-hydrogen-medium", effort: "medium" },
    operator: { model: "gemini-4-hydrogen-medium", effort: "medium" },
    "test-writer": { model: "gemini-4-hydrogen-medium", effort: "medium" },
    reviewer: { model: "gemini-4-hydrogen-medium", effort: "medium" },
    thinker: { model: "gemini-4-hydrogen-medium", effort: "medium" },
  },
  opencode: {
    executor: { model: "opencode/big-pickle", effort: null },
    explorer: { model: "opencode/big-pickle", effort: null },
    operator: { model: "opencode/big-pickle", effort: null },
    "test-writer": { model: "opencode/big-pickle", effort: null },
    reviewer: { model: "opencode/big-pickle", effort: null },
    thinker: { model: "opencode/big-pickle", effort: null },
  },
};

const PRIORITIZED_MODELS: Record<EngineName, string[]> = {
  codex: ["gpt-5.6-luna", "gpt-5.6-sol"],
  antigravity: ["gemini-4-hydrogen-medium", "gemini-4-hydrogen-high", "gemini-4-neon-medium"],
  opencode: [],
};

const AGENT_DESCRIPTION_KEYS: Record<AgentName, MessageKey> = {
  executor: "agent_desc_executor",
  explorer: "agent_desc_explorer",
  operator: "agent_desc_operator",
  "test-writer": "agent_desc_test_writer",
  reviewer: "agent_desc_reviewer",
  thinker: "agent_desc_thinker",
};

const EFFORTS: Record<EngineName, readonly string[]> = {
  codex: ["minimal", "low", "medium", "high", "xhigh"],
  antigravity: ["low", "medium", "high", "xhigh", "max"],
  opencode: [],
};

const PLANNER_MODELS = ["opus", "fable", "sonnet", "haiku"];

const CUSTOM_MODEL = "__sdd_worker_custom_model__";

type PromptChoice<T> = {
  name: string;
  value: T;
  description?: string;
  disabled?: boolean | string;
  checked?: boolean;
};

function configuredAdapters(config: SddConfig): EngineName[] {
  return parseEnabledEngines(config.adapters?.enabled) ?? [];
}

function modelChoices(
  models: string[],
  current: string,
  lang: Lang,
  prioritized: string[] = [],
): PromptChoice<string>[] {
  const ordered = [current, ...prioritized.filter((model) => models.includes(model)), ...models];
  const unique = [...new Set(ordered.filter((model) => model.trim().length > 0))];
  if (current && !unique.includes(current)) {
    unique.push(current);
  }

  return [
    ...unique.map((model) => ({
      name: model,
      value: model,
      description: model === current ? t(lang, "setup_currently_configured") : undefined,
    })),
    { name: t(lang, "setup_custom_model_choice"), value: CUSTOM_MODEL },
  ];
}

function effortChoices(engine: EngineName, current: string, lang: Lang): PromptChoice<string>[] {
  const values = [...EFFORTS[engine]];
  if (current && !values.includes(current)) {
    return [
      ...values.map((effort) => ({ name: effort, value: effort })),
      { name: current, value: current, description: t(lang, "setup_currently_configured") },
    ];
  }
  return values.map((effort) => ({
    name: effort,
    value: effort,
    description: effort === current ? t(lang, "setup_currently_configured") : undefined,
  }));
}

export function saveAgentSelection(
  config: SddConfig,
  agent: AgentName,
  engine: EngineName,
  model: string,
  effort: string | null,
): void {
  config.agents ??= {};
  config.agents[agent] = { ...config.agents[agent], engine, model };
  if (effort) config.agents[agent].effort = effort;
  else delete config.agents[agent].effort;
}

async function configureAgents(
  config: SddConfig,
  enabled: EngineName[],
  lang: Lang,
): Promise<void> {
  config.agents ??= {};
  const catalogs = new Map<EngineName, string[]>();
  const catalogFor = async (engine: EngineName): Promise<string[]> => {
    const cached = catalogs.get(engine);
    if (cached) return cached;
    const catalog = await getModelCatalog(engine);
    console.log(t(lang, "setup_model_catalog", {
      source: `${engine}/${catalog.source}`,
      count: catalog.models.length,
    }));
    catalogs.set(engine, catalog.models);
    return catalog.models;
  };

  for (const agent of AGENTS) {
    const existing = config.agents[agent] ?? {};
    const existingEngine = parseEngine(existing.engine);
    const defaultEngine = existingEngine && enabled.includes(existingEngine)
      ? existingEngine
      : enabled[0];
    const engine = enabled.length === 1
      ? enabled[0]
      : await select<EngineName>({
          message: t(lang, "setup_engine_prompt", {
            agent,
            description: t(lang, AGENT_DESCRIPTION_KEYS[agent]),
          }),
          choices: enabled.map((value) => ({ name: value, value })),
          default: defaultEngine,
        });
    const defaults = DEFAULTS[engine][agent];
    const models = await catalogFor(engine);
    const currentModel = existingEngine === engine && existing.model
      ? existing.model
      : defaults.model;
    const selectedModel = await select({
      message: t(lang, "setup_model_select", {
        agent,
        description: t(lang, AGENT_DESCRIPTION_KEYS[agent]),
      }),
      choices: modelChoices(models, currentModel, lang, PRIORITIZED_MODELS[engine]),
      default: currentModel,
    });
    const model = selectedModel === CUSTOM_MODEL
      ? await input({
          message: t(lang, "setup_custom_model_prompt", { agent }),
          default: currentModel,
          required: true,
          validate: (value) => value.trim().length > 0 || t(lang, "setup_custom_model_required"),
        })
      : selectedModel;
    let effort: string | null = null;
    if (EFFORTS[engine].length > 0) {
      const currentEffort = existingEngine === engine && existing.effort
        ? existing.effort
        : defaults.effort ?? EFFORTS[engine][0];
      effort = await select({
        message: t(lang, "setup_effort_prompt", { agent }),
        choices: effortChoices(engine, currentEffort, lang),
        default: currentEffort,
      });
    }

    saveAgentSelection(config, agent, engine, model, effort);
  }
}

async function configurePlannerModel(config: SddConfig, lang: Lang): Promise<string> {
  const current = config.planner?.model ?? DEFAULT_PLANNER_MODEL;
  const selectedModel = await select({
    message: t(lang, "setup_planner_model_prompt"),
    choices: modelChoices(PLANNER_MODELS, current, lang),
    default: current,
  });
  const model = selectedModel === CUSTOM_MODEL
    ? await input({
        message: t(lang, "setup_custom_model_prompt", { agent: "planner" }),
        default: current,
        required: true,
        validate: (value) => value.trim().length > 0 || t(lang, "setup_custom_model_required"),
      })
    : selectedModel;

  config.planner = { ...(config.planner ?? {}), model };
  return model;
}

async function configureClaudeAssets(config: SddConfig, lang: Lang): Promise<void> {
  const targetDir = claudeUserDir();

  if (await confirm({
    message: t(lang, "setup_install_skills_confirm"),
    default: true,
  })) {
    await installSkills(targetDir, lang);
    console.log(t(lang, "setup_install_skills_success"));
  }

  if (await confirm({
    message: t(lang, "setup_install_hooks_confirm"),
    default: true,
  })) {
    await installHooks(targetDir, lang);
    console.log(t(lang, "setup_install_hooks_success"));
  }

  if (await confirm({
    message: t(lang, "setup_install_planner_confirm"),
    default: true,
  })) {
    const plannerModel = await configurePlannerModel(config, lang);
    await installPlannerAgent(targetDir, lang, plannerModel);
    console.log(t(lang, "setup_install_planner_success"));
  }

  if (await confirm({
    message: t(lang, "setup_install_claude_md_confirm"),
    default: true,
  })) {
    const mode = await select<ClaudeMdInstallMode | "skip">({
      message: t(lang, "setup_claude_md_mode"),
      choices: [
        {
          name: t(lang, "setup_claude_md_marker"),
          value: "marker",
        },
        { name: t(lang, "setup_claude_md_overwrite"), value: "overwrite" },
        { name: t(lang, "setup_claude_md_skip"), value: "skip" },
      ],
      default: "marker",
    });
    if (mode !== "skip") {
      await appendClaudeMdTemplate(targetDir, mode, lang);
      console.log(t(lang, "setup_claude_md_success"));
    }
  }
}

async function configureAdapters(config: SddConfig, lang: Lang): Promise<EngineName[]> {
  const configured = configuredAdapters(config);
  const enabled = await checkbox<EngineName>({
    message: t(lang, "setup_adapter_prompt"),
    required: true,
    choices: ENGINE_NAMES.map((engine) => ({
      name: engine,
      value: engine,
      checked: configured.length === 0 ? engine === "codex" : configured.includes(engine),
    })),
  });

  config.adapters = { ...(config.adapters ?? {}), enabled };
  return enabled;
}

function printNonInteractiveMessage(lang: Lang): void {
  console.error(t(lang, "setup_non_interactive"));
}

export async function runSetup(workspace: string, lang: Lang = "en"): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    printNonInteractiveMessage(lang);
    return 1;
  }

  const config = await loadUserConfig();
  const enabled = await configureAdapters(config, lang);
  await configureAgents(config, enabled, lang);

  await configureClaudeAssets(config, lang);

  // Persist the choices before checking the executables so a failed setup can
  // be resumed with the values just entered. A failed check must not leave a
  // stale Ready marker from a previous setup run.
  delete config.ready;
  await saveUserConfig(config);

  const usedEngines = [...new Set(
    AGENTS.map((agent) => parseEngine(config.agents?.[agent]?.engine)).filter(
      (engine): engine is EngineName => engine !== undefined,
    ),
  )];
  const checks = await Promise.all(usedEngines.map(async (engine) => ({
    engine,
    result: await captureCommand(resolveExecutable(engineExecutable(engine)), ["--version"], {
      cwd: workspace,
    }),
  })));
  const missing = checks.filter(({ result }) => result.code !== 0);
  if (missing.length > 0) {
    console.error(t(lang, "setup_engine_failure", {
      engines: missing.map(({ engine }) => engine).join(", "),
    }));
    return 1;
  }

  const readyCheck = checks[0];
  config.ready = { engine: readyCheck.engine, checked_at: new Date().toISOString() };
  await saveUserConfig(config);
  console.log(t(lang, "setup_ready", {
    engine: readyCheck.engine,
    version: readyCheck.result.stdout.trim().split(/\r?\n/)[0] || t(lang, "setup_available"),
  }));
  return 0;
}
