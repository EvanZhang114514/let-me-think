import { DEFAULT_LOCALE, getCopy } from './core/copy.mjs';
import { TIERS, localDateKey } from './core/state-core.mjs';
import { needsGentleNudgeForTierChange } from './decision.js';

const POPUP_META = {
  zh: {
    web: '网页',
    antigravity: 'AGY',
    total: '今日',
    ollama: 'Ollama 语义兜底',
    ollamaOffline: '如需 Ollama 语义兜底请启动本地桥接（127.0.0.1:47831）',
    bridgeOnline: '桥接已连接',
    bridgeOffline: '独立模式',
    sync: '同步',
    siteEnabled: '已在当前网站启用',
    siteDisabled: '已在当前网站停用',
    siteUnlisted: '未内置的 AI 网站',
    siteEnableBtn: '在此网站启用',
  },
  en: {
    web: 'Web',
    antigravity: 'AGY',
    total: 'Today',
    ollama: 'Ollama fallback',
    ollamaOffline: 'Start local bridge (127.0.0.1:47831) to use Ollama fallback',
    bridgeOnline: 'Bridge online',
    bridgeOffline: 'Standalone',
    sync: 'Sync',
    siteEnabled: 'Enabled on this site',
    siteDisabled: 'Disabled on this site',
    siteUnlisted: 'Custom / unlisted site',
    siteEnableBtn: 'Enable on this site',
  },
};

const els = {
  localeToggle: document.getElementById('locale-toggle'),
  siteCard: document.getElementById('site-card'),
  siteHost: document.getElementById('site-host'),
  siteStatus: document.getElementById('site-status'),
  siteToggleWrap: document.getElementById('site-toggle-wrap'),
  siteToggle: document.getElementById('site-toggle'),
  siteEnableBtn: document.getElementById('site-enable-btn'),
  tierList: document.getElementById('tier-list'),
  nudgeCard: document.getElementById('nudge-card'),
  nudgeTitle: document.getElementById('nudge-title'),
  nudgeBody: document.getElementById('nudge-body'),
  nudgeCancel: document.getElementById('nudge-cancel'),
  nudgeConfirm: document.getElementById('nudge-confirm'),
  statWebLabel: document.getElementById('stat-web-label'),
  statWebValue: document.getElementById('stat-web-value'),
  statAgyLabel: document.getElementById('stat-agy-label'),
  statAgyValue: document.getElementById('stat-agy-value'),
  statTotalLabel: document.getElementById('stat-total-label'),
  statTotalValue: document.getElementById('stat-total-value'),
  ollamaLabel: document.getElementById('ollama-label'),
  ollamaToggle: document.getElementById('ollama-toggle'),
  ollamaNote: document.getElementById('ollama-note'),
  bridgeStatus: document.getElementById('bridge-status'),
  syncBtn: document.getElementById('sync-btn'),
};

let currentState = {
  config: { level: 'medium', ollamaEnabled: false },
  statsBySource: { web: {}, antigravity: {} },
  bridgeConnected: false,
  locale: DEFAULT_LOCALE,
};
let pendingTier = null;
let currentSite = null; // { tabId, hostname, origin, url, builtIn, isCustom, enabled }

function sumDayBucket(bucket) {
  if (!bucket || typeof bucket !== 'object') {
    return 0;
  }
  let total = 0;
  for (const val of Object.values(bucket)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      total += val;
    }
  }
  return total;
}

function sendMessage(payload) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}

function matchPatternMatchesUrl(pattern, urlStr) {
  try {
    const u = new URL(urlStr);
    const m = pattern.match(/^(https?|\*):\/\/([^/]+)(\/.*)$/);
    if (!m) return false;
    const [, scheme, hostPat, pathPat] = m;
    if (scheme !== '*' && u.protocol !== scheme + ':') return false;
    const host = u.hostname.toLowerCase();
    if (hostPat.startsWith('*.')) {
      const base = hostPat.slice(2).toLowerCase();
      if (host !== base && !host.endsWith('.' + base)) return false;
    } else if (hostPat !== '*' && host !== hostPat.toLowerCase()) {
      return false;
    }
    const escaped = pathPat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    const pathRe = new RegExp('^' + escaped + '$', 'i');
    return pathRe.test(u.pathname + u.search);
  } catch {
    return false;
  }
}

function isBuiltInSupportedUrl(urlStr) {
  try {
    const manifest = chrome.runtime?.getManifest?.();
    const matches = manifest?.content_scripts?.[0]?.matches;
    if (!Array.isArray(matches)) return false;
    return matches.some((pat) => matchPatternMatchesUrl(pat, urlStr));
  } catch {
    return false;
  }
}

function renderSiteCard(meta) {
  if (!currentSite || !els.siteCard) {
    if (els.siteCard) els.siteCard.hidden = true;
    return;
  }
  els.siteCard.hidden = false;
  els.siteHost.textContent = currentSite.hostname;

  const isSupported = currentSite.builtIn || currentSite.isCustom;
  if (isSupported) {
    els.siteStatus.textContent = currentSite.enabled ? meta.siteEnabled : meta.siteDisabled;
    els.siteToggleWrap.hidden = false;
    els.siteToggle.checked = Boolean(currentSite.enabled);
    els.siteEnableBtn.hidden = true;
  } else {
    els.siteStatus.textContent = meta.siteUnlisted;
    els.siteToggleWrap.hidden = true;
    els.siteEnableBtn.hidden = false;
    els.siteEnableBtn.textContent = meta.siteEnableBtn;
  }
}

function render() {
  const locale = currentState.locale === 'en' ? 'en' : DEFAULT_LOCALE;
  const copy = getCopy(locale);
  const meta = POPUP_META[locale];
  const activeTier = currentState.config?.level || 'medium';

  document.documentElement.lang = locale;
  els.localeToggle.textContent = locale === 'zh' ? 'EN' : '中文';

  renderSiteCard(meta);

  els.tierList.textContent = '';
  for (const tier of TIERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tier-btn${tier === activeTier ? ' active' : ''}`;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(tier === activeTier));
    const label = document.createElement('span');
    label.className = 'tier-label';
    label.textContent = copy.tiers[tier];
    btn.appendChild(label);
    const descText = copy.tierDescriptions?.[tier];
    if (descText) {
      const desc = document.createElement('span');
      desc.className = 'tier-desc';
      desc.textContent = descText;
      btn.appendChild(desc);
    }
    btn.addEventListener('click', () => onTierSelected(tier));
    els.tierList.appendChild(btn);
  }

  if (pendingTier) {
    els.nudgeCard.hidden = false;
    els.nudgeTitle.textContent = copy.modal.titleNudge;
    els.nudgeBody.textContent = copy.gentleNudge;
    els.nudgeCancel.textContent = copy.modal.btnTryAgain;
    els.nudgeConfirm.textContent = copy.modal.btnConfirmContinue;
  } else {
    els.nudgeCard.hidden = true;
  }

  const today = localDateKey();
  const webCount = sumDayBucket(currentState.statsBySource?.web?.[today]);
  const agyCount = sumDayBucket(currentState.statsBySource?.antigravity?.[today]);

  els.statWebLabel.textContent = meta.web;
  els.statWebValue.textContent = String(webCount);
  els.statAgyLabel.textContent = meta.antigravity;
  els.statAgyValue.textContent = String(agyCount);
  els.statTotalLabel.textContent = meta.total;
  els.statTotalValue.textContent = String(webCount + agyCount);

  els.ollamaLabel.textContent = meta.ollama;
  els.ollamaToggle.checked = Boolean(currentState.config?.ollamaEnabled);
  els.ollamaNote.textContent = meta.ollamaOffline;
  els.ollamaNote.hidden = !(els.ollamaToggle.checked && !currentState.bridgeConnected);

  els.bridgeStatus.textContent = currentState.bridgeConnected ? meta.bridgeOnline : meta.bridgeOffline;
  els.bridgeStatus.classList.toggle('online', Boolean(currentState.bridgeConnected));
  els.syncBtn.textContent = meta.sync;
}

async function applyConfigPatch(patch) {
  const res = await sendMessage({ type: 'LMT_SET_CONFIG', patch });
  if (res && res.config) {
    currentState = {
      ...currentState,
      config: res.config,
      bridgeConnected: Boolean(res.bridgeConnected),
    };
  }
  pendingTier = null;
  render();
}

function onTierSelected(nextTier) {
  const currentTier = currentState.config?.level || 'medium';
  if (nextTier === currentTier) {
    pendingTier = null;
    render();
    return;
  }
  if (needsGentleNudgeForTierChange(currentTier, nextTier)) {
    pendingTier = nextTier;
    render();
    return;
  }
  applyConfigPatch({ level: nextTier });
}

els.nudgeCancel.addEventListener('click', () => {
  pendingTier = null;
  render();
});

els.nudgeConfirm.addEventListener('click', () => {
  if (pendingTier) {
    applyConfigPatch({ level: pendingTier });
  }
});

els.ollamaToggle.addEventListener('change', () => {
  applyConfigPatch({ ollamaEnabled: els.ollamaToggle.checked });
});

els.localeToggle.addEventListener('click', async () => {
  const nextLocale = currentState.locale === 'zh' ? 'en' : 'zh';
  const res = await sendMessage({ type: 'LMT_SET_LOCALE', locale: nextLocale });
  if (res?.locale) {
    currentState.locale = res.locale;
    render();
  }
});

els.syncBtn.addEventListener('click', async () => {
  const res = await sendMessage({ type: 'LMT_SYNC_BRIDGE' });
  if (res && res.config) {
    currentState = res;
    render();
  }
});

els.siteToggle?.addEventListener('change', async () => {
  if (!currentSite) return;
  const enabled = els.siteToggle.checked;
  const res = await sendMessage({
    type: 'LMT_SET_SITE_ENABLED',
    hostname: currentSite.hostname,
    enabled,
  });
  if (res?.ok) {
    currentSite.enabled = res.enabled;
    render();
  }
});

els.siteEnableBtn?.addEventListener('click', async () => {
  if (!currentSite) return;
  try {
    let granted = true;
    if (typeof chrome?.permissions?.request === 'function') {
      granted = await chrome.permissions.request({ origins: [`${currentSite.origin}/*`] });
    }
    if (!granted) return;
    const res = await sendMessage({
      type: 'LMT_REGISTER_CUSTOM_SITE',
      origin: currentSite.origin,
      hostname: currentSite.hostname,
      tabId: currentSite.tabId,
    });
    if (res?.ok) {
      currentSite.isCustom = true;
      currentSite.enabled = true;
      render();
    }
  } catch {
    // Ignore permission prompt cancellation.
  }
});

async function loadActiveTabSite() {
  try {
    if (typeof chrome?.tabs?.query !== 'function') return;
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.url) return;
    const parsed = new URL(tab.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    const siteState = await sendMessage({
      type: 'LMT_GET_SITE_STATE',
      hostname: parsed.hostname,
      origin: parsed.origin,
    });
    currentSite = {
      tabId: tab.id,
      hostname: parsed.hostname.toLowerCase(),
      origin: parsed.origin,
      url: tab.url,
      builtIn: isBuiltInSupportedUrl(tab.url),
      isCustom: Boolean(siteState?.isCustom),
      enabled: siteState ? siteState.enabled !== false : true,
    };
  } catch {
    currentSite = null;
  }
}

async function init() {
  const [localRes] = await Promise.all([
    sendMessage({ type: 'LMT_GET_LOCAL_STATE' }),
    loadActiveTabSite(),
  ]);
  if (localRes && localRes.config) {
    currentState = localRes;
  }
  render();

  sendMessage({ type: 'LMT_SYNC_BRIDGE' }).then((syncRes) => {
    if (syncRes && syncRes.config) {
      currentState = syncRes;
      render();
    }
  });
}

init();
