import type { EngineName } from "../types.js";
import type { EngineAdapter } from "./base.js";
import { antigravityAdapter } from "./antigravity.js";
import { codexAdapter } from "./codex.js";
import { opencodeAdapter } from "./opencode.js";

const adapters: Record<EngineName, EngineAdapter> = {
  codex: codexAdapter,
  opencode: opencodeAdapter,
  antigravity: antigravityAdapter,
};

export function getAdapter(name: EngineName): EngineAdapter {
  return adapters[name];
}
