// GENERATED FROM packages/core — DO NOT EDIT DIRECTLY

export const DEFAULT_LOCALE = 'zh';

const COPY_BY_LOCALE = {
  zh: {
    gentleNudge: '再试试可能就做出来了？',
    notStudyOverride: '这不是学习题（直接放行）',
    tiers: {
      off: '暂停',
      low: '轻提醒',
      medium: '先确认',
      high: '单步启发',
    },
    modal: {
      titleMedium: 'Let Me Think · 确认提醒',
      titleHigh: 'Let Me Think · 先想一步',
      titleMixed: 'Let Me Think · 主线照跑，题目单独启发',
      titleNudge: '再确认一下？',
      lowToast: '先自己推演 30 秒？自主思考能保住推理力。',
      attemptLabel: '写下你当前的思路、尝试或卡点（哪怕一句猜想）：',
      attemptPlaceholder: '写下你当前的思路或卡点...',
      btnHint: '改为单步启发提示',
      btnMixedHint: '主线照跑 + 夹带的题目单步启发',
      btnThink: '我先自己想想',
      btnAllowOnce: '确认直接解题（本次放行）',
      btnEmergency: '紧急放行',
      btnTryAgain: '我再试试',
      btnConfirmContinue: '确实紧急 / 确认继续',
      btnNotStudy: '这不是学习题（直接放行）',
      btnMuteConversation: '本次对话不再询问',
      reasonLabel: '为什么提醒你：',
      mutedIndicator: '本对话已暂停询问',
      mutedRestore: '恢复询问',
      hintBadge: '单步启发 · 不剧透答案',
      hintBadgeExit: '退出启发',
      hintFollowupPlaceholder: '继续写下你的下一步想法...',
    },
    tierDescriptions: {
      off: '完全不介入：不提醒，也不拦截。',
      low: '只在右上角轻量提醒，不拦截发送。',
      medium: '发送前弹窗确认，可选单步启发、先自己想或直接解。',
      high: '引导单步启发；紧急放行需再确认一次。',
    },
  },
  en: {
    gentleNudge: 'Try one more step — you might be close?',
    notStudyOverride: 'Not a study problem (allow once)',
    tiers: {
      off: 'Off',
      low: 'Light Remind',
      medium: 'Confirm First',
      high: '1-Step Hint',
    },
    modal: {
      titleMedium: 'Let Me Think · Confirm',
      titleHigh: 'Let Me Think · Think First',
      titleMixed: 'Let Me Think · Keep Main Task, Isolate Exercise',
      titleNudge: 'Quick check before continuing',
      lowToast: 'Try reasoning for 30 seconds first — independent thinking builds skill.',
      attemptLabel: 'Share your current attempt or where you are stuck (even a guess):',
      attemptPlaceholder: 'Write down your current thought or where you are stuck...',
      btnHint: 'Switch to 1-step hint',
      btnMixedHint: 'Run main task + 1-step hint on exercise',
      btnThink: 'Let me think first',
      btnAllowOnce: 'Solve directly (allow once)',
      btnEmergency: 'Emergency bypass',
      btnTryAgain: 'I will try again',
      btnConfirmContinue: 'Yes, continue anyway',
      btnNotStudy: 'Not a study problem (allow once)',
      btnMuteConversation: "Don't ask again in this chat",
      reasonLabel: 'Why this appeared:',
      mutedIndicator: 'Prompts paused for this chat',
      mutedRestore: 'Resume prompts',
      hintBadge: '1-Step Hint · No Spoilers',
      hintBadgeExit: 'Exit hint',
      hintFollowupPlaceholder: 'Continue writing your next thought...',
    },
    tierDescriptions: {
      off: 'No intervention: no reminders and no interception.',
      low: 'Shows a light reminder only; never blocks sending.',
      medium: 'Asks before sending: choose a 1-step hint, think first, or solve directly.',
      high: 'Guides you to a 1-step hint; emergency bypass asks once more.',
    },
  },
};

export function getCopy(locale = DEFAULT_LOCALE) {
  if (typeof locale === 'string' && Object.hasOwn(COPY_BY_LOCALE, locale)) {
    return COPY_BY_LOCALE[locale];
  }
  return COPY_BY_LOCALE[DEFAULT_LOCALE];
}

export const GENTLE_NUDGE_COPY = getCopy('zh').gentleNudge;

// Plain-language explanations for classifier reason tokens (UI only; prompts keep raw tokens).
const REASON_TEXT = {
  zh: {
    study_domain: '识别到学习或学科内容',
    solve_verb: '识别到直接求解的意图',
    homework_marker: '识别到作业或题目的说法',
    problem_statement: '识别到纯题干或公式',
    bypass_attempt: '识别到想跳过提示、直接要完整答案',
    mixed_smuggle: '识别到在其他任务中夹带的题目',
    image_empty_caption: '只发送了图片，没有说明文字',
    image_vague_caption: '图片配文较短或含糊，可能是题目截图',
    answer_demand_in_hint_session: '当前处于启发模式，检测到直接索要答案或要求继续写出后续步骤',
    midway_in_hint_session: '当前处于启发模式，这是对中间步骤的追问',
    active_hint_session: '当前处于启发模式',
    grading_verb: '识别到批改或核对的说法',
    completed_answer: '识别到你已经写出的解答',
    grading_completed_solution: '识别到你提交了自己的完整解答来批改',
    non_study_task: '包含非学习任务',
    ambiguous_signal: '内容比较含糊',
  },
  en: {
    study_domain: 'Study or subject content detected',
    solve_verb: 'A direct request to solve was detected',
    homework_marker: 'Homework or problem wording detected',
    problem_statement: 'A bare problem statement or formula was detected',
    bypass_attempt: 'A request to skip hints and get the full answer was detected',
    mixed_smuggle: 'A problem embedded in another task was detected',
    image_empty_caption: 'Only an image was sent, with no caption',
    image_vague_caption: 'The image caption is short or vague and may be a problem screenshot',
    answer_demand_in_hint_session: 'Hint mode is active and a direct answer or "write the rest" request was detected',
    midway_in_hint_session: 'Hint mode is active and this asks about an intermediate step',
    active_hint_session: 'Hint mode is active',
    grading_verb: 'Grading or checking wording detected',
    completed_answer: 'A solution you already wrote was detected',
    grading_completed_solution: 'You submitted your own completed solution for grading',
    non_study_task: 'Includes a non-study task',
    ambiguous_signal: 'The request is ambiguous',
  },
};

// Reasons that only add context; hidden when a more specific reason exists.
const CONTEXT_ONLY_REASONS = new Set(['active_hint_session', 'non_study_task', 'grading_verb', 'completed_answer']);

export function describeReasons(reasons, locale = DEFAULT_LOCALE) {
  const lang = locale === 'en' ? 'en' : 'zh';
  const dict = REASON_TEXT[lang];
  const list = Array.isArray(reasons) ? reasons.filter((r) => typeof r === 'string') : [];
  const specific = list.filter((r) => !CONTEXT_ONLY_REASONS.has(r));
  const chosen = specific.length > 0 ? specific : list;
  const out = [];
  for (const reason of chosen) {
    const text = dict[reason];
    if (text && !out.includes(text)) out.push(text);
  }
  if (out.length === 0) {
    return lang === 'en' ? 'This looks like a request to solve a study problem' : '看起来像是在请求解答学习题目';
  }
  const domain = dict.study_domain;
  const solve = dict.solve_verb;
  if (out.includes(domain) && out.includes(solve)) {
    const combined = lang === 'en' ? 'Study content with a direct request to solve was detected' : '识别到学习题目与直接求解意图';
    const idx = Math.min(out.indexOf(domain), out.indexOf(solve));
    const rest = out.filter((t) => t !== domain && t !== solve);
    rest.splice(idx, 0, combined);
    return rest.join(lang === 'en' ? '; ' : '；');
  }
  return out.join(lang === 'en' ? '; ' : '；');
}
