// GENERATED FROM packages/extension/decision.js — DO NOT EDIT DIRECTLY
(function () {
  function shouldInterceptKeydown(event) {
    if (!event) {
      return false;
    }
    if (event.isComposing === true || event.keyCode === 229 || event.which === 229) {
      return false;
    }
    if (event.shiftKey === true) {
      return false;
    }
    return event.key === 'Enter';
  }

  function createSendGuard() {
    let generation = 0;
    let armedGeneration = 0;
    let inFlight = false;

    return {
      get generation() {
        return generation;
      },
      allowOnce(fn) {
        if (inFlight) {
          return undefined;
        }
        generation += 1;
        const token = generation;
        armedGeneration = token;
        inFlight = true;
        queueMicrotask(() => {
          if (armedGeneration === token) {
            armedGeneration = 0;
          }
        });
        try {
          if (typeof fn === 'function') {
            return fn();
          }
          return undefined;
        } finally {
          inFlight = false;
          if (armedGeneration === token) {
            armedGeneration = 0;
          }
        }
      },
      shouldBypass() {
        if (armedGeneration === 0) {
          return false;
        }
        armedGeneration = 0;
        return true;
      },
    };
  }

  function decideWebSubmission({
    tier = 'medium',
    classification = null,
    activeHintSession = null,
    bypassActive = false,
  } = {}) {
    const intent = classification?.intent ?? 'ALLOW_NON_STUDY';
    const hasImageAttachment = Boolean(classification?.hasImageAttachment);
    const isBypassAttempt = Boolean(classification?.isDirectBypassAttempt);
    const isMixed = intent === 'MIXED_SMUGGLE';
    const isStudyRelated = intent === 'STUDY_SOLVE' || isMixed;
    const allowNotStudyOverride = Boolean(hasImageAttachment && isStudyRelated);

    const base = {
      isMixed,
      isFollowUp: false,
      isBypassAttempt,
      isImageTriggered: allowNotStudyOverride,
      allowNotStudyOverride,
    };

    if (tier === 'off' || bypassActive === true) {
      return { action: 'allow', ...base };
    }

    if (intent === 'ALLOW_NON_STUDY' || intent === 'ALLOW_GRADING') {
      return { action: 'allow', ...base };
    }

    if (isMixed) {
      if (tier === 'low') {
        return { action: 'remind', ...base };
      }
      // In both medium and high modes, prioritize keeping the main task running
      // over blocking/termination by routing MIXED_SMUGGLE to mixed_gate.
      return { action: 'mixed_gate', ...base };
    }

    // STUDY_SOLVE
    if (tier === 'low') {
      return { action: 'remind', ...base };
    }
    if (tier === 'medium') {
      return { action: 'confirm', ...base };
    }
    if (tier === 'high') {
      if (activeHintSession && !isBypassAttempt) {
        return { action: 'followup_hint', ...base, isFollowUp: true };
      }
      return { action: 'gate', ...base };
    }

    return { action: 'allow', ...base };
  }

  function needsGentleNudgeForTierChange(fromTier, toTier) {
    return fromTier === 'high' && toTier !== 'high';
  }

  globalThis.LetMeThinkDecision = Object.freeze({
    shouldInterceptKeydown,
    createSendGuard,
    decideWebSubmission,
    needsGentleNudgeForTierChange,
  });
})();
