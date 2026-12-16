import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { SddConfig } from "../config.js";
import { saveAgentSelection } from "../setup.js";

test("saveAgentSelection stores the effort selected during setup", () => {
  const config: SddConfig = {
    agents: { executor: { engine: "codex", model: "old-model", effort: "low" } },
  };

  saveAgentSelection(config, "executor", "antigravity", "gemini-4-hydrogen-xhigh", "xhigh");

  assert.deepEqual(config.agents?.executor, {
    engine: "antigravity",
    model: "gemini-4-hydrogen-xhigh",
    effort: "xhigh",
  });
});
