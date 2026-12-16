---
"sdd-worker": minor
---

Add an Antigravity (`agy`) engine adapter and make Codex optional. Workers can
now run headlessly through `agy -p --output-format stream-json` inside the
terminal sandbox, with model/effort selection, `agy models` discovery, and
per-attempt usage/denied-action metadata in `status.yaml`. Setup and doctor no
longer require Codex: only engines an agent actually resolves to must be
installed, so an antigravity-only configuration stays Ready. The legacy
`gemini` engine name is accepted as an alias for `antigravity`, and a model or
effort stored for one engine no longer leaks into a dispatch on another.
