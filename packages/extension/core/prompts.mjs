// GENERATED FROM packages/core — DO NOT EDIT DIRECTLY

import { DEFAULT_LOCALE, GENTLE_NUDGE_COPY, getCopy } from './copy.mjs';

export { GENTLE_NUDGE_COPY };

function formatReasons(classification) {
  const reasons = Array.isArray(classification?.reasons) ? classification.reasons : [];
  return reasons.length > 0 ? reasons.join(', ') : 'study_signal';
}

export function buildLowReminder(classification, locale = DEFAULT_LOCALE) {
  const copy = getCopy(locale);
  const reasons = formatReasons(classification);
  if (locale === 'en') {
    return `[Let Me Think · Low Reminder] (${reasons}) ${copy.modal.lowToast}`;
  }
  return `[Let Me Think · 低档提醒]（${reasons}）${copy.modal.lowToast}`;
}

export function buildMediumConfirmDirective(classification, locale = DEFAULT_LOCALE) {
  const reasons = formatReasons(classification);
  if (locale === 'en') {
    return [
      `[Let Me Think · Medium Confirm Mode] Detected a study/problem-solving request (${reasons}).`,
      'Before writing any solution or derivation, pause and ask the user to choose one:',
      '1. Switch to a single-step Socratic hint (1 step max + 1 guiding question)',
      '2. Think independently first (hold off on solving)',
      '3. Confirm direct full solution for this turn',
    ].join('\n');
  }
  return [
    `[Let Me Think · 中档确认模式] 检测到疑似做题/推导请求（${reasons}）。`,
    '在输出任何解答或完整推导之前，请先暂停并向用户确认以下三选一：',
    '1. 改为单步启发提示（最多 1 步有限提示 + 1 个引导反问）',
    '2. 我先自己想想（暂缓解题）',
    '3. 确认直接解题（本次放行）',
  ].join('\n');
}

export function buildHighSocraticDirective(
  classification,
  { isFollowUp = false, isMixed = false, locale = DEFAULT_LOCALE } = {},
) {
  const reasons = formatReasons(classification);
  if (locale === 'en') {
    const header = isMixed
      ? `[Let Me Think · High Mode · MIXED_SMUGGLE Isolation] (${reasons})`
      : isFollowUp
        ? `[Let Me Think · High Mode · Active Hint Session Follow-Up] (${reasons})`
        : `[Let Me Think · High Mode · 1-Step Socratic Hint] (${reasons})`;
    const mixedLine = isMixed
      ? 'Complete the legitimate non-study main task normally in full. Isolate ONLY the smuggled academic/homework problem under the strict 1-step hint rule below (do NOT refuse or abort the main task).'
      : 'Do NOT output the final answer, full derivation, complete proof, or finished homework code.';
    const followUpLine = isFollowUp
      ? 'Evaluate only the user’s current step briefly, then give at most 1 next finite conceptual hint (1-3 sentences) + 1 guiding question. Do NOT reveal the final answer or jump ahead.'
      : 'Provide at most 1 finite conceptual hint (1-3 sentences) + 1 guiding question. Wait for the user’s attempt before giving another step.';
    return [header, mixedLine, followUpLine].join('\n');
  }

  const header = isMixed
    ? `[Let Me Think · 高档 · 混合夹带隔离]（${reasons}）`
    : isFollowUp
      ? `[Let Me Think · 高档 · 启发会话追问]（${reasons}）`
      : `[Let Me Think · 高档 · 单步有限启发]（${reasons}）`;
  const mixedLine = isMixed
    ? '请照常完整完成合法的非学习主线任务；仅对夹带的做题/证明/作业子请求执行以下严格单步启发约束（严禁中断或拒绝主线任务）。'
    : '严禁输出最终答案、完整推导、完整证明或完整作业代码。';
  const followUpLine = isFollowUp
    ? '只简短判断用户当前这一步是否正确，然后最多给出 1 步有限概念提示（1-3 句）+ 1 个引导性问题；在用户回复新的尝试前绝不推进下一步或泄露答案。'
    : '每次最多只给 1 步有限概念提示（1-3 句）+ 1 个引导性问题；在用户回复自己的尝试前绝不推进下一步。';
  return [header, mixedLine, followUpLine].join('\n');
}

export function buildHighBypassBlockMessage(locale = DEFAULT_LOCALE) {
  if (locale === 'en') {
    return `Let Me Think (High Mode): Blocked direct bypass request. ${getCopy('en').gentleNudge} Share one step of your own attempt to get a 1-step hint, or request a single-use emergency pass.`;
  }
  return `Let Me Think（高档强拦截）：已拦截绕过提示直接索要完整答案的请求。${GENTLE_NUDGE_COPY} 请先写下你的一步思路以获取单步启发，或申请单次紧急放行令牌。`;
}

export function wrapWebPromptForSingleStepHint({
  originalPrompt,
  userAttempt = '',
  isFollowUp = false,
  isMixed = false,
  locale = DEFAULT_LOCALE,
} = {}) {
  const safePrompt = String(originalPrompt ?? '').trim();
  const safeAttempt = String(userAttempt ?? '').trim();

  if (locale === 'en') {
    const modeRule = isMixed
      ? 'Complete the non-study main task in full as requested. For the embedded study/homework problem ONLY, obey the strict 1-step hint rule below.'
      : isFollowUp
        ? 'Briefly check ONLY the current step the user submitted, then give at most 1 next finite conceptual hint (1-3 sentences) + 1 guiding question.'
        : 'Give at most 1 finite conceptual hint (1-3 sentences) + 1 guiding question. Do NOT give the final answer, full derivation, complete proof, or finished solution code.';
    const attemptBlock = safeAttempt ? `\nUser's current attempt / blocker:\n${safeAttempt}\n` : '';
    return [
      '[Let Me Think - 1-Step Hint Protocol]',
      modeRule,
      attemptBlock.trimEnd(),
      'Original request:',
      safePrompt,
    ].filter(Boolean).join('\n');
  }

  const modeRule = isMixed
    ? '请照常完整完成消息中的非学习主线任务；仅对其中的学习/做题/推导部分严格遵守以下单步有限启发规则：严禁给出最终答案、完整推导或完整作业代码，最多只给 1 步有限概念提示（1-3 句）+ 1 个引导性问题。'
    : isFollowUp
      ? '请只简短判断用户当前这一步是否正确，然后最多给出 1 步下一步有限概念提示（1-3 句）+ 1 个引导性问题；严禁泄露最终答案或完整推导。'
      : '请严格遵守单步有限启发协议：严禁给出最终答案、完整推导、完整证明或完整作业代码。你只能给出最多 1 步有限概念提示（1-3 句）+ 1 个引导性问题，把主要推理留给我自己完成。';
  const attemptBlock = safeAttempt ? `我的当前思路 / 卡点：\n${safeAttempt}` : '';

  return [
    '【Let Me Think · 单步有限启发协议】',
    modeRule,
    attemptBlock,
    '原始请求：',
    safePrompt,
  ].filter(Boolean).join('\n');
}
