---
name: let-me-think
description: Manage Let Me Think study guardrail tiers (off/low/medium/high), view local stats, run single-step Socratic tutoring, and issue two-step confirmed emergency passes.
---

# Let Me Think

Use the `let-me-think` MCP tools to inspect and manage the local study guardrail (`~/.let-me-think/state.json`):

- `let_me_think_status`: Inspect current tier, Ollama fallback setting, active emergency pass count, and merged stats totals.
- `let_me_think_set_level`: Switch tier between `off`, `low`, `medium`, and `high`.
  - Lowering from `high` requires two-step confirmation: call once without `confirmed`, share the returned gentle nudge message (`GENTLE_NUDGE_COPY`) with the user, and only call again with `confirmed: true` if the user explicitly confirms.
- `let_me_think_emergency_pass`: Issue a single-use 300s pass scoped to `conversationId` (or `global`).
  - Always requires two-step confirmation (`confirmed: true`) after showing the gentle nudge message.
- `let_me_think_stats`: Show merged totals and per-source breakdown (`web` and `antigravity`).

## Single-Step Socratic Tutoring Protocol (`high` Mode)

1. Never output the final answer, full derivation, complete proof, or finished homework code.
2. Give at most **1 finite conceptual hint (1–3 sentences) + 1 guiding question**.
3. On follow-up turns during an active `hintSession`, briefly check only the user's current step before offering at most 1 next finite hint.
4. For `MIXED_SMUGGLE` messages, complete the legitimate non-study main task in full while isolating only the smuggled academic exercise under the 1-step hint protocol.
