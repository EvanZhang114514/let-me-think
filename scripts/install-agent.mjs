import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installAntigravityPlugin } from './install-plugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TEMPLATES_DIR = path.join(REPO_ROOT, 'templates', 'agents');
const HOOK_SCRIPT = path.join(REPO_ROOT, 'scripts', 'agent-hook.mjs');
const MCP_SERVER = path.join(REPO_ROOT, 'packages', 'antigravity-plugin', 'scripts', 'mcp_server.mjs');

export const SUPPORTED_TARGETS = Object.freeze([
  'claude-code',
  'cursor',
  'windsurf',
  'codex',
  'antigravity',
  'mcp',
  'all',
]);

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeOrPlan(actions, filePath, content, dryRun) {
  actions.push({ path: filePath, action: fs.existsSync(filePath) ? 'update' : 'create' });
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

function appendSectionIfMissing(existing, marker, block) {
  if (!existing.trim()) return block.trim() + '\n';
  if (existing.includes(marker)) return existing;
  return existing.trimEnd() + '\n\n' + block.trim() + '\n';
}

function quoteForShell(p) {
  return /\s/.test(p) ? `"${p}"` : p;
}

function buildMcpEntry() {
  return {
    command: 'node',
    args: [MCP_SERVER],
  };
}

function installClaudeCode(targetDir, dryRun, actions) {
  const settingsPath = path.join(targetDir, '.claude', 'settings.json');
  const existing = readJsonSafe(settingsPath);
  const hooks = existing.hooks && typeof existing.hooks === 'object' ? { ...existing.hooks } : {};
  const list = Array.isArray(hooks.UserPromptSubmit) ? [...hooks.UserPromptSubmit] : [];
  const cmd = `node ${quoteForShell(HOOK_SCRIPT)} --platform claude-code`;
  const already = list.some((entry) =>
    Array.isArray(entry?.hooks) && entry.hooks.some((h) => typeof h?.command === 'string' && h.command.includes('agent-hook.mjs')),
  );
  if (!already) {
    list.push({ hooks: [{ type: 'command', command: cmd }] });
  }
  hooks.UserPromptSubmit = list;
  const next = { ...existing, hooks };
  writeOrPlan(actions, settingsPath, JSON.stringify(next, null, 2) + '\n', dryRun);

  const skillSrc = fs.readFileSync(path.join(TEMPLATES_DIR, 'SKILL.md'), 'utf8');
  writeOrPlan(actions, path.join(targetDir, '.claude', 'skills', 'let-me-think', 'SKILL.md'), skillSrc, dryRun);
}

function installCursor(targetDir, dryRun, actions) {
  const ruleSrc = fs.readFileSync(path.join(TEMPLATES_DIR, 'cursor-rule.mdc'), 'utf8');
  writeOrPlan(actions, path.join(targetDir, '.cursor', 'rules', 'let-me-think.mdc'), ruleSrc, dryRun);

  const hooksPath = path.join(targetDir, '.cursor', 'hooks.json');
  const existingHooks = readJsonSafe(hooksPath);
  const hooks = existingHooks.hooks && typeof existingHooks.hooks === 'object' ? { ...existingHooks.hooks } : {};
  const beforeList = Array.isArray(hooks.beforeSubmitPrompt) ? [...hooks.beforeSubmitPrompt] : [];
  const cmd = `node ${quoteForShell(HOOK_SCRIPT)} --platform cursor`;
  if (!beforeList.some((h) => typeof h?.command === 'string' && h.command.includes('agent-hook.mjs'))) {
    beforeList.push({ command: cmd });
  }
  hooks.beforeSubmitPrompt = beforeList;
  writeOrPlan(
    actions,
    hooksPath,
    JSON.stringify({ version: existingHooks.version || 1, ...existingHooks, hooks }, null, 2) + '\n',
    dryRun,
  );

  const mcpPath = path.join(targetDir, '.cursor', 'mcp.json');
  const existingMcp = readJsonSafe(mcpPath);
  const mcpServers = existingMcp.mcpServers && typeof existingMcp.mcpServers === 'object'
    ? { ...existingMcp.mcpServers }
    : {};
  mcpServers['let-me-think'] = buildMcpEntry();
  writeOrPlan(actions, mcpPath, JSON.stringify({ ...existingMcp, mcpServers }, null, 2) + '\n', dryRun);
}

function installWindsurf(targetDir, dryRun, actions) {
  const snippet = fs.readFileSync(path.join(TEMPLATES_DIR, '.windsurfrules'), 'utf8');
  const rulesPath = path.join(targetDir, '.windsurfrules');
  const existing = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : '';
  const merged = appendSectionIfMissing(existing, 'Let Me Think — Study & Reasoning Guardrail', snippet);
  writeOrPlan(actions, rulesPath, merged, dryRun);
}

function installCodex(targetDir, dryRun, actions) {
  const snippet = fs.readFileSync(path.join(TEMPLATES_DIR, 'AGENTS.md'), 'utf8');
  const agentsPath = path.join(targetDir, 'AGENTS.md');
  const existing = fs.existsSync(agentsPath) ? fs.readFileSync(agentsPath, 'utf8') : '';
  const merged = appendSectionIfMissing(existing, 'Let Me Think — Study & Reasoning Guardrail', snippet);
  writeOrPlan(actions, agentsPath, merged, dryRun);

  const skillSrc = fs.readFileSync(path.join(TEMPLATES_DIR, 'SKILL.md'), 'utf8');
  writeOrPlan(actions, path.join(targetDir, '.agents', 'skills', 'let-me-think', 'SKILL.md'), skillSrc, dryRun);
}

function installMcp(targetDir, dryRun, actions) {
  const mcpPath = path.join(targetDir, '.mcp.json');
  const existing = readJsonSafe(mcpPath);
  const mcpServers = existing.mcpServers && typeof existing.mcpServers === 'object'
    ? { ...existing.mcpServers }
    : {};
  mcpServers['let-me-think'] = buildMcpEntry();
  writeOrPlan(actions, mcpPath, JSON.stringify({ ...existing, mcpServers }, null, 2) + '\n', dryRun);
}

export function installAgent({ target = 'all', dir = process.cwd(), dryRun = false } = {}) {
  const normalizedTarget = String(target || '').trim().toLowerCase();
  if (!SUPPORTED_TARGETS.includes(normalizedTarget)) {
    throw new Error(`Unsupported target "${target}". Supported: ${SUPPORTED_TARGETS.join(', ')}`);
  }

  const targetDir = path.resolve(dir);
  const actions = [];
  const targetsToRun = normalizedTarget === 'all'
    ? ['claude-code', 'cursor', 'windsurf', 'codex', 'mcp']
    : [normalizedTarget];

  for (const t of targetsToRun) {
    if (t === 'claude-code') installClaudeCode(targetDir, dryRun, actions);
    else if (t === 'cursor') installCursor(targetDir, dryRun, actions);
    else if (t === 'windsurf') installWindsurf(targetDir, dryRun, actions);
    else if (t === 'codex') installCodex(targetDir, dryRun, actions);
    else if (t === 'mcp') installMcp(targetDir, dryRun, actions);
    else if (t === 'antigravity') {
      const pluginDir = path.join(targetDir, '.gemini', 'antigravity', 'plugins', 'let-me-think');
      actions.push({ path: pluginDir, action: fs.existsSync(pluginDir) ? 'update' : 'create' });
      if (!dryRun) {
        installAntigravityPlugin({ homeDir: targetDir, repoRoot: REPO_ROOT });
      }
    }
  }

  return {
    target: normalizedTarget,
    dir: targetDir,
    dryRun: Boolean(dryRun),
    actions,
  };
}

function parseArgs(argv) {
  const opts = { target: 'all', dir: process.cwd(), dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) {
      opts.target = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--target=')) {
      opts.target = arg.slice('--target='.length);
    } else if (arg === '--dir' && argv[i + 1]) {
      opts.dir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      opts.dir = arg.slice('--dir='.length);
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--home') {
      opts.dir = os.homedir();
    }
  }
  return opts;
}

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const result = installAgent(opts);
  const mode = result.dryRun ? '[dry-run]' : '[installed]';
  console.log(`[let-me-think] ${mode} target=${result.target} dir=${result.dir}`);
  for (const a of result.actions) {
    console.log(`  - ${a.action}: ${a.path}`);
  }
}
