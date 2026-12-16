# sdd-worker

## 0.5.0

### Minor Changes

- 8e0095b: Add an Antigravity (`agy`) engine adapter and make Codex optional. Workers can
  now run headlessly through `agy -p --output-format stream-json` inside the
  terminal sandbox, with model/effort selection, `agy models` discovery, and
  per-attempt usage/denied-action metadata in `status.yaml`. Setup and doctor no
  longer require Codex: only engines an agent actually resolves to must be
  installed, so an antigravity-only configuration stays Ready. The legacy
  `gemini` engine name is accepted as an alias for `antigravity`, and a model or
  effort stored for one engine no longer leaks into a dispatch on another.

  Dispatch prompts are now built by one shared helper for every engine: the
  dispatch, its inputs, and the report/review schema are inlined into the
  prompt instead of pointing the worker at files to read, cutting the fixed
  per-step context cost of those read round-trips. Oversized briefs fall back
  to the file-pointer prompt. Antigravity defaults to medium effort, matching
  the vendor default; xhigh remains available per agent.

## 0.4.2

### Patch Changes

- 740916d: Docs: spell out SDD as "Spec-Driven Development" in the package description, npm README, and the distributed `CLAUDE.md` templates. The acronym was previously never expanded anywhere, and the README's "subagent worker" phrasing invited reading it as "Subagent-Driven Development". Adds a `spec-driven-development` npm keyword.

## 0.4.1

### Patch Changes

- ba21b3d: Fix `sdd-worker guide` failing with "playbook not found" when installed globally via `npm install -g sdd-worker`. `docs/ORCHESTRATION.md` is now packaged as an asset and resolved through the same `assetPath` helper used for other shipped assets, instead of a relative path that assumed the monorepo's directory layout.
- 215831d: `sdd-worker setup` now lets you explicitly choose the model for the `planner` Claude Code subagent (opus/fable/sonnet/haiku or a custom name), stored as `planner.model` in the user config and written into the installed `planner.md` agent's `model:` frontmatter. Defaults to `opus`. Previously the planner's model selection relied on an implicit "Fable if available, else fall back" prompt-controlled behavior described only in CLAUDE.md.

## 0.4.0

### Minor Changes

- d96a608: `setup --lang ja` now installs Japanese translations of the distributed Claude Code assets (SKILL.md files, the planner agent definition, the SDD boundary hook document, and the CLAUDE.md template), not just localized CLI prompts. English remains the default and the fallback when a Japanese asset is missing.

## 0.3.0

### Minor Changes

- Add changesets-based version management and English-first i18n: `setup` and `doctor` now output English by default, with `--lang ja` for Japanese.
