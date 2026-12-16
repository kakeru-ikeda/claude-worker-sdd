import { captureCommand, runCommand } from "../shell.js";
import type { EngineAdapter } from "./base.js";
import { buildDispatchPrompt, filePrompt, summarizeCommand } from "./prompt.js";

export const opencodeAdapter: EngineAdapter = {
  name: "opencode",
  async run(input) {
    const agent = input.task.engine.agent ?? input.task.agent;
    const prompt = await buildDispatchPrompt(input);
    const args = ["run", prompt, "--agent", agent];
    // The dispatch is inlined in the prompt; attach the file only when the
    // prompt fell back to pointing at it.
    if (prompt === filePrompt(input.dispatchPath)) {
      args.push("--file", input.dispatchPath);
    }
    args.push("--dangerously-skip-permissions");

    const exitCode = await runCommand("opencode", args, {
      cwd: input.workspace,
      stdoutPath: input.stdoutPath,
      stderrToStdout: true,
    });

    return { exitCode, command: summarizeCommand("opencode", args) };
  },
  async listModels() {
    const result = await captureCommand("opencode", ["models"], { cwd: process.cwd() });
    if (result.code !== 0) return null;

    const models = [...new Set(result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
    return { models, source: "cli" as const };
  },
};
