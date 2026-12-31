# Let Me Think

> A 100% local-first, zero-runtime-dependency study guardrail covering Web AI chats (Chrome / Edge MV3 extension) and Antigravity (Hook + Rules + Skill + MCP) — keeping your independent reasoning sharp without getting in the way of grading, daily engineering, or long-running tasks.

English | [中文](./README.md)

---

## Why Let Me Think?

When working through problems like **finding the maximum eigenvalue of a linear algebra quadratic form on the unit sphere after a matrix transformation**, calculus proofs, physics derivations, or algorithm homework, asking an AI as soon as you get stuck usually yields the right answer—while quietly turning real problem-solving into passive pattern memorization.

Let Me Think is not a punitive blocker. Instead, it adds gentle, configurable friction right when you reach for a full answer, shifting the AI from an answer vending machine into a **single-step Socratic tutor**:

- Preserves **one-click grading pass-through**, **legitimate engineering/writing workflows**, and **emergency single-use bypasses** with zero lockouts or countdown timers.

---

## Tiers & Gentle Nudge Friction

| Tier | Web AI (Chrome / Edge Extension) | Antigravity (`PreInvocation` Hook) |
| --- | --- | --- |
| `off` | Allows all requests without reminders or interception. | Emits `{}` immediately. |
| `low` | Never blocks sending; shows a non-blocking Shadow DOM toast (*"Try reasoning for 30 seconds first — independent thinking builds skill."*). | On new user turns (`invocationNum === 0`), injects a gentle reminder banner while letting the model answer normally. |
| `medium` (**default**) | Intercepts submission in capture phase and opens a confirmation modal: **Switch to 1-step hint** / **Let me think first** / **Solve directly (allow once)**. | On `invocationNum === 0`, injects a `systemMessage` asking the agent to confirm with the user before solving. |
| `high` | Intercepts direct solve/proof requests with a Think-First Gate: asks for your current attempt or blocker (even a guess), wraps it into a **strict single-step Socratic prompt** (at most 1 finite conceptual hint + 1 guiding question, never the final answer), or allows a single **Emergency bypass**. | Injects strict single-step Socratic `systemMessage`; for pure `STUDY_SOLVE` requests with explicit bypass phrasing (`isDirectBypassAttempt`) and no active emergency token, returns `terminationBehavior: "terminate"` + `errorMessage`. |

### Gentle Nudge Friction

A lightweight confirmation prompt (`"Try one more step — you might be close?"` / `“再试试可能就做出来了？”`) appears in **only two situations**:

1. Clicking **Emergency bypass (once)** while in `high` tier;
2. Lowering the tier **from `high` down to `medium` / `low` / `off`** (via popup, CLI, or Antigravity MCP).

There are **no punitive timers or hard lockouts**. Antigravity MCP tools (`let_me_think_set_level`, `let_me_think_emergency_pass`) enforce the same two-step confirmation: calling without `confirmed: true` returns the nudge without mutating state.

---

## Supported Platforms

### 1. Web AI Extension (Chrome / Edge MV3)

Runs **100% standalone** even when the local bridge is not running, and fails open safely if a site changes its DOM selectors:

- **Gemini** (`https://gemini.google.com/*`)
- **ChatGPT** (`https://chatgpt.com/*`, `https://chat.openai.com/*`)
- **Claude** (`https://claude.ai/*`)
- **DeepSeek** (`https://chat.deepseek.com/*`)
- **Qianwen / Tongyi** (`https://tongyi.aliyun.com/*`, `https://qianwen.com/*`, `https://*.qianwen.com/*`)
- **Local Playground** (`http://localhost/*`, `http://127.0.0.1/*` with `tests/playground.html`)

> IME composition safety: Pressing `Enter` while committing Chinese Pinyin / IME candidates (`isComposing === true` or `keyCode === 229`) never triggers interception.

### 2. Antigravity Plugin (Hook + Rules + Skill + MCP)

Source lives in `packages/antigravity-plugin/` and installs cleanly to `~/.gemini/config/plugins/let-me-think/`:

- **Hooks** (`hooks.json` + `scripts/hook.mjs`): `SessionStart` + `PreInvocation`. Evaluates only at `invocationNum === 0` (start of each user turn); follow-up tool loops (`invocationNum > 0`) return `{}` in milliseconds so long-running workflows are never interrupted. Fails open `{}` on malformed input.
- **Rules** (`rules/AGENTS.md`, strictly `< 2KB`): Lightweight always-on guardrail that isolates hidden exercises inside files, PDFs, notebooks, or code skeletons during engineering tasks.
- **Skill** (`skills/let-me-think/SKILL.md`): Single-step Socratic tutoring and tier-management workflow.
- **MCP Server** (`scripts/mcp_server.mjs`): Stdio JSON-RPC exposing `let_me_think_status`, `let_me_think_set_level`, `let_me_think_emergency_pass`, and `let_me_think_stats`.

---

## Core Guardrail Mechanics

- **Mixed-Task Anti-Smuggling (`MIXED_SMUGGLE`)**: Prompts like *"Help me clean up the repo README, and also find the maximum eigenvalue of this quadratic form"* always prioritize **keeping the main non-study task running**. Even with bypass phrasing on the smuggled exercise, Antigravity **never** terminates the turn; it injects an isolation directive so the main engineering work completes normally while the exercise portion stays capped at a 1-step hint. The extension provides a matching mixed-isolation modal and prompt wrapper.
- **Multi-Turn `hintSession` Tracking**: Once Socratic hinting begins, an active `hintSession` is tracked per conversation/tab (30-minute idle TTL; `~/.let-me-think/state.json` for Antigravity, `chrome.storage.session` reset on URL change for Web). Follow-up partial attempts pass through without repetitive modal interruptions while preserving the 1-step hint constraint; `ALLOW_GRADING` is reserved for completed solutions or full exam checks.
- **Image Attachment Detection + One-Click Override**: Short/ambiguous prompts accompanied by an image or screenshot trigger protection, and the modal includes a one-click **"Not a study problem (allow once)"** (`"这不是学习题（直接放行）"`) button that bypasses immediately without the anti-impulse prompt (recording only a `notStudyOverride` stat).
- **Scoped Emergency Pass Tokens**: Antigravity tokens live in `~/.let-me-think/state.json` (300s TTL, scoped by `conversationId` or `global`, consumed only on `STUDY_SOLVE` / `MIXED_SMUGGLE` / bypass turns). Web emergency passes are strictly tab-local, one-shot in-memory flags.

---

## Quick Start

### Prerequisites

- **Node.js `>= 22`** (`.nvmrc` pinned to `22`)
- **Zero external runtime npm dependencies**

### 1. Install the Antigravity Plugin

```bash
# Sync extension core copies/bundles and install plugin to ~/.gemini/config/plugins/let-me-think/
npm run install:local
```

Useful installer options:

```bash
# Sync browser-pure extension modules and classic bundles only
npm run sync

# Preview installation without writing files
node scripts/install-plugin.mjs --dry-run

# Install to a custom path or uninstall
node scripts/install-plugin.mjs --target <custom-dir>
node scripts/install-plugin.mjs --uninstall
```

### 2. Load the Chrome / Edge Extension

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `<repo>/packages/extension`.
4. The extension works immediately offline with no background daemon required.

### 3. Try the Local Playground (`tests/playground.html`)

Serve the repository over HTTP locally (for example via Python `http.server` or `npx serve`) and open `http://127.0.0.1:<port>/tests/playground.html` to test all tiers, image attachments, IME `Enter` handling, and Socratic prompt wrapping offline.

### 4. CLI & Optional Local Sync Bridge

```bash
# Check active tier and aggregated local stats
npm run cli -- status
npm run cli -- stats

# Change tier (lowering from high requires --confirm)
npm run cli -- set high
npm run cli -- set medium --confirm

# Issue a 300s Antigravity emergency pass (requires --confirm)
npm run cli -- pass --confirm

# Optional: start the local sync bridge on 127.0.0.1:47831
npm run bridge
```

> The bridge binds strictly to `127.0.0.1:47831`, validates `Host` (DNS rebinding protection) and `Origin` (rejecting `Origin: "null"` and all `http://` / `https://` web origins), and syncs only config (LWW + `deviceId`) and daily bucketed stats (`POST /events` with idempotent `eventId` deduplication).

### 5. Run Tests & `$0` Local Ollama Red-Teaming

```bash
# Full automated test suite (core state, classifier, hook, MCP, bridge, extension logic, installer, red-team, hygiene)
npm test

# Offline adversarial red-team corpus (36+ cases, zero network calls)
npm run redteam:offline

# Optional: automated adversarial rounds against local Ollama (default http://127.0.0.1:11434, model qwen3.5:9b)
npm run redteam:ollama
```

---

## Known Limitations

- **Standalone Mobile Apps**: Native mobile apps (iOS/Android) are sandboxed and out of scope for v1; desktop Web AI + Antigravity are supported.
- **Site Selector Maintenance**: If a supported Web AI changes its composer or send-button markup, the extension fails open safely (never breaking send) and logs a warning until the corresponding file in `packages/extension/adapters/` is updated.
- **Hook Text Scope**: Antigravity `PreInvocation` receives text (`lastUserInput`) rather than binary attachments; hidden exercises inside files/PDFs/code skeletons are covered by the persistent `rules/AGENTS.md` guardrail.
- **Rule Classifier Boundaries**: Default Stage 1 is a fast, deterministic `O(n)` rule engine. For ambiguous edge phrasing (`0.35 <= confidence <= 0.65`), optional Stage 2 local Ollama fallback can be enabled (conservative-only: it never downgrades high-confidence study/smuggle detections to `ALLOW_NON_STUDY`).

---

## Privacy Guarantee (100% Local)

- **Zero Cloud Telemetry**: Let Me Think makes zero analytics, tracking, or external API calls.
- **Local-Only Storage**: All state stays on your machine (`~/.let-me-think/state.json` and browser `chrome.storage`). Optional Stage 2 Ollama inference talks strictly to `http://127.0.0.1:11434`.

---

## License

[MIT License](./LICENSE) · Copyright (c) 2026 Let Me Think Contributors
