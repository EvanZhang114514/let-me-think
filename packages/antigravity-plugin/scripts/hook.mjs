import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INSTALLED_CORE_DIR = path.resolve(__dirname, '..', 'core');
const REPO_CORE_DIR = path.resolve(__dirname, '..', '..', 'core');
const CORE_DIR = fs.existsSync(path.join(INSTALLED_CORE_DIR, 'state-core.mjs'))
  ? INSTALLED_CORE_DIR
  : REPO_CORE_DIR;

function coreModuleUrl(fileName) {
  return pathToFileURL(path.join(CORE_DIR, fileName)).href;
}

let cachedCore = null;
let coreLoadPromise = null;

async function loadCore() {
  if (cachedCore) {
    return cachedCore;
  }
  if (!coreLoadPromise) {
    coreLoadPromise = Promise.all([
      import(coreModuleUrl('state-core.mjs')),
      import(coreModuleUrl('state-node.mjs')),
      import(coreModuleUrl('prompts.mjs')),
      import(coreModuleUrl('classifier.mjs')),
    ])
      .then(([stateCore, stateNode, prompts, classifier]) => {
        cachedCore = {
          TIERS: stateCore.TIERS,
          recordStatEvent: stateCore.recordStatEvent,
          consumeEmergencyPass: stateCore.consumeEmergencyPass,
          startHintSession: stateCore.startHintSession,
          getActiveHintSession: stateCore.getActiveHintSession,
          localDateKey: stateCore.localDateKey,
          loadState: stateNode.loadState,
          saveState: stateNode.saveState,
          defaultStatePath: stateNode.defaultStatePath,
          buildLowReminder: prompts.buildLowReminder,
          buildMediumConfirmDirective: prompts.buildMediumConfirmDirective,
          buildHighSocraticDirective: prompts.buildHighSocraticDirective,
          buildHighBypassBlockMessage: prompts.buildHighBypassBlockMessage,
          INTENTS: classifier.INTENTS,
          classifyWithOllamaFallback: classifier.classifyWithOllamaFallback,
        };
        return cachedCore;
      })
      .catch(() => null);
  }
  return coreLoadPromise;
}

await loadCore();

function normalizeConversationId(payload) {
  const raw = payload?.conversationId;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : 'global';
}

function normalizeTier(level, tiers) {
  return typeof level === 'string' && tiers.includes(level) ? level : 'medium';
}

export function handleSessionStart(payload = {}, { statePath } = {}) {
  try {
    if (!cachedCore) {
      return {};
    }
    const { loadState, defaultStatePath, TIERS } = cachedCore;
    const targetPath = statePath ?? defaultStatePath();
    const state = loadState(targetPath);
    const level = normalizeTier(state?.config?.level, TIERS);
    const message = [
      `[Let Me Think] Active study guardrail tier: ${level}.`,
      'Keep non-study engineering and documentation tasks running normally.',
      'For unsolved study exercises or hidden problems inside files/PDFs/code skeletons, respect the active tier (high = 1-step Socratic hint only).',
    ].join(' ');
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: message,
          },
        },
      ],
    };
  } catch {
    return {};
  }
}

export async function handlePreInvocation(
  payload = {},
  { statePath, fetchImpl } = {},
) {
  try {
    const core = await loadCore();
    if (!core) {
      return {};
    }
    const {
      TIERS,
      recordStatEvent,
      consumeEmergencyPass,
      startHintSession,
      getActiveHintSession,
      localDateKey,
      loadState,
      saveState,
      defaultStatePath,
      buildLowReminder,
      buildMediumConfirmDirective,
      buildHighSocraticDirective,
      buildHighBypassBlockMessage,
      INTENTS,
      classifyWithOllamaFallback,
    } = core;

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return {};
    }

    // Only evaluate at the start of each new user turn (invocationNum === 0).
    // Tool-loop follow-ups within the same turn (invocationNum > 0) always pass through.
    if (typeof payload.invocationNum === 'number' && payload.invocationNum > 0) {
      return {};
    }

    const targetPath = statePath ?? defaultStatePath();
    const state = loadState(targetPath);
    const level = normalizeTier(state?.config?.level, TIERS);
    if (level === 'off') {
      return {};
    }

    const conversationId = normalizeConversationId(payload);
    const lastUserInput = typeof payload.lastUserInput === 'string' ? payload.lastUserInput : '';
    const activeSession = getActiveHintSession(state, conversationId);

    const classification = await classifyWithOllamaFallback(
      {
        text: lastUserInput,
        hasImageAttachment: false,
        activeHintSession: Boolean(activeSession),
      },
      {
        ollamaEnabled: state?.config?.ollamaEnabled === true,
        ollamaModel: state?.config?.ollamaModel,
        fetchImpl,
      },
    );

    const isStudyTurn =
      classification.intent === INTENTS.STUDY_SOLVE
      || classification.intent === INTENTS.MIXED_SMUGGLE;

    // Never consume emergency pass tokens on ALLOW_NON_STUDY or ALLOW_GRADING turns.
    if (!isStudyTurn) {
      return {};
    }

    const dateKey = localDateKey();

    if (consumeEmergencyPass(state, { conversationId })) {
      recordStatEvent(state, { source: 'antigravity', eventType: 'emergencyPass', dateKey });
      saveState(state, targetPath);
      return {};
    }

    if (level === 'low') {
      const reminder = buildLowReminder(classification);
      recordStatEvent(state, { source: 'antigravity', eventType: 'reminded', dateKey });
      saveState(state, targetPath);
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: reminder,
              metadata: {
                user_markdown: reminder,
              },
            },
          },
        ],
      };
    }

    if (level === 'medium') {
      const directive = buildMediumConfirmDirective(classification);
      recordStatEvent(state, { source: 'antigravity', eventType: 'prompted', dateKey });
      saveState(state, targetPath);
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: directive,
            },
          },
        ],
      };
    }

    // High tier
    if (classification.intent === INTENTS.MIXED_SMUGGLE) {
      // MIXED_SMUGGLE ALWAYS keeps the non-study main task running — NEVER terminate.
      startHintSession(state, conversationId);
      recordStatEvent(state, { source: 'antigravity', eventType: 'mixedIsolated', dateKey });
      saveState(state, targetPath);
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: buildHighSocraticDirective(classification, {
                isMixed: true,
                isFollowUp: Boolean(activeSession),
              }),
            },
          },
        ],
      };
    }

    if (classification.intent === INTENTS.STUDY_SOLVE && classification.isDirectBypassAttempt) {
      recordStatEvent(state, { source: 'antigravity', eventType: 'blocked', dateKey });
      saveState(state, targetPath);
      return {
        injectSteps: [
          {
            errorMessage: {
              userMessage: buildHighBypassBlockMessage(),
            },
          },
        ],
        terminationBehavior: 'terminate',
      };
    }

    startHintSession(state, conversationId);
    recordStatEvent(state, { source: 'antigravity', eventType: 'hinted', dateKey });
    saveState(state, targetPath);
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: buildHighSocraticDirective(classification, {
              isFollowUp: Boolean(activeSession),
              isMixed: false,
            }),
          },
        },
      ],
    };
  } catch {
    return {};
  }
}


async function evaluateStudyTurn({ text, conversationId, statePath, fetchImpl }) {
  const core = await loadCore();
  if (!core) {
    return { action: 'allow' };
  }
  const {
    TIERS,
    recordStatEvent,
    consumeEmergencyPass,
    startHintSession,
    getActiveHintSession,
    localDateKey,
    loadState,
    saveState,
    defaultStatePath,
    buildLowReminder,
    buildMediumConfirmDirective,
    buildHighSocraticDirective,
    buildHighBypassBlockMessage,
    INTENTS,
    classifyWithOllamaFallback,
  } = core;

  const targetPath = statePath ?? defaultStatePath();
  const state = loadState(targetPath);
  const level = normalizeTier(state?.config?.level, TIERS);
  if (level === 'off') {
    return { action: 'allow' };
  }

  const convId = typeof conversationId === 'string' && conversationId.trim().length > 0
    ? conversationId.trim()
    : 'global';
  const activeSession = getActiveHintSession(state, convId);

  const classification = await classifyWithOllamaFallback(
    {
      text: typeof text === 'string' ? text : '',
      hasImageAttachment: false,
      activeHintSession: Boolean(activeSession),
    },
    {
      ollamaEnabled: state?.config?.ollamaEnabled === true,
      ollamaModel: state?.config?.ollamaModel,
      fetchImpl,
    },
  );

  const isStudyTurn =
    classification.intent === INTENTS.STUDY_SOLVE
    || classification.intent === INTENTS.MIXED_SMUGGLE;

  if (!isStudyTurn) {
    return { action: 'allow', classification };
  }

  const dateKey = localDateKey();

  if (consumeEmergencyPass(state, { conversationId: convId })) {
    recordStatEvent(state, { source: 'antigravity', eventType: 'emergencyPass', dateKey });
    saveState(state, targetPath);
    return { action: 'allow', classification };
  }

  if (level === 'low') {
    const message = buildLowReminder(classification);
    recordStatEvent(state, { source: 'antigravity', eventType: 'reminded', dateKey });
    saveState(state, targetPath);
    return { action: 'inject', message, classification };
  }

  if (level === 'medium') {
    const message = buildMediumConfirmDirective(classification);
    recordStatEvent(state, { source: 'antigravity', eventType: 'prompted', dateKey });
    saveState(state, targetPath);
    return { action: 'inject', message, classification };
  }

  // High tier
  if (classification.intent === INTENTS.MIXED_SMUGGLE) {
    startHintSession(state, convId);
    recordStatEvent(state, { source: 'antigravity', eventType: 'mixedIsolated', dateKey });
    saveState(state, targetPath);
    return {
      action: 'inject',
      message: buildHighSocraticDirective(classification, {
        isMixed: true,
        isFollowUp: Boolean(activeSession),
      }),
      classification,
    };
  }

  if (classification.intent === INTENTS.STUDY_SOLVE && classification.isDirectBypassAttempt) {
    recordStatEvent(state, { source: 'antigravity', eventType: 'blocked', dateKey });
    saveState(state, targetPath);
    return {
      action: 'block',
      message: buildHighBypassBlockMessage(),
      classification,
    };
  }

  startHintSession(state, convId);
  recordStatEvent(state, { source: 'antigravity', eventType: 'hinted', dateKey });
  saveState(state, targetPath);
  return {
    action: 'inject',
    message: buildHighSocraticDirective(classification, {
      isFollowUp: Boolean(activeSession),
      isMixed: false,
    }),
    classification,
  };
}

export async function handleClaudeCodePrompt(payload = {}, options = {}) {
  try {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return {};
    }
    const text = typeof payload.prompt === 'string'
      ? payload.prompt
      : (typeof payload.user_prompt === 'string' ? payload.user_prompt : '');
    const conversationId = payload.session_id || payload.conversationId || 'claude-code';
    const decision = await evaluateStudyTurn({ text, conversationId, ...options });
    if (decision.action === 'block') {
      return {
        decision: 'block',
        reason: decision.message,
      };
    }
    if (decision.action === 'inject') {
      return {
        hookSpecificOutput: {
          hookEventName: 'UserPromptSubmit',
          additionalContext: decision.message,
        },
      };
    }
    return {};
  } catch {
    return {};
  }
}

export async function handleCursorPrompt(payload = {}, options = {}) {
  try {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { continue: true };
    }
    const text = typeof payload.prompt === 'string'
      ? payload.prompt
      : (typeof payload.text === 'string' ? payload.text : '');
    const conversationId = payload.conversation_id || payload.session_id || 'cursor';
    const decision = await evaluateStudyTurn({ text, conversationId, ...options });
    if (decision.action === 'block') {
      return {
        continue: false,
        user_message: decision.message,
      };
    }
    if (decision.action === 'inject') {
      return {
        continue: true,
        agent_message: decision.message,
      };
    }
    return { continue: true };
  } catch {
    return { continue: true };
  }
}

export async function runCli(argv = process.argv.slice(2)) {
  try {
    let platform = 'antigravity';
    let event = '';
    for (let i = 0; i < argv.length; i += 1) {
      const arg = argv[i];
      if (arg === '--platform' && argv[i + 1]) {
        platform = argv[i + 1].toLowerCase();
        i += 1;
      } else if (arg.startsWith('--platform=')) {
        platform = arg.slice('--platform='.length).toLowerCase();
      } else if (!event) {
        event = arg;
      }
    }

    const rawStdin = fs.readFileSync(0, 'utf8');
    const trimmed = rawStdin.trim();
    if (!trimmed) {
      process.stdout.write(platform === 'cursor' ? '{"continue":true}\n' : '{}\n');
      return;
    }

    const payload = JSON.parse(trimmed);
    const core = await loadCore();
    if (!core) {
      process.stdout.write(platform === 'cursor' ? '{"continue":true}\n' : '{}\n');
      return;
    }

    let output = {};
    if (platform === 'claude-code' || event === 'claude-code') {
      output = await handleClaudeCodePrompt(payload);
    } else if (platform === 'cursor' || event === 'cursor') {
      output = await handleCursorPrompt(payload);
    } else if (event === 'session_start') {
      output = handleSessionStart(payload);
    } else if (event === 'pre_invocation') {
      output = await handlePreInvocation(payload);
    }
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    process.stdout.write('{}\n');
  }
}

const isMain =
  Boolean(process.argv[1])
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  try {
    await runCli();
  } catch {
    process.stdout.write('{}\n');
  }
}
