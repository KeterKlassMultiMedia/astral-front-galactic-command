// ============================================================================
// SHARED MUTABLE STATE, NAMESPACED STORAGE, INPUT BUFFER, UTIL & LOGGING
// ============================================================================
export const APP_STORAGE_NAMESPACE = 'kkmm.astral_front';
export const SAVE_SCHEMA_VERSION = 3;

export const STORAGE_KEYS = Object.freeze({
  CAMPAIGN: `${APP_STORAGE_NAMESPACE}.campaign.v${SAVE_SCHEMA_VERSION}`,
  PREFS: `${APP_STORAGE_NAMESPACE}.prefs.v1`
});

export const LEGACY_SAVE_KEYS = Object.freeze([
  'astralFrontSaveV2',
  'astralFrontSaveV1'
]);

export const RESOURCE_MIN = 0;
export const RESOURCE_MAX = 999999;

export const state = {
  G: null,
  view: 'GALAXY',
  selected: null,
  selectedUnitIds: new Set(),
  selectedShipHull: 'CORVETTE',
  selectedRegType: 'INFANTRY',
  selectedBuilding: 'FORTIFY',
  hoverNode: null,
  combat: null,
  logLines: [],
  lastToast: '',
  animTime: 0,
  chosenDifficulty: 'NORMAL',
  jumpTrails: [],
  enemyTurnPaused: false,
  turnInProgress: false,
  lastCompletedTurn: 0,
  storageStatus: 'OK'
};

export const cInput = {
  keys: {},
  mouseX: 0,
  mouseY: 0,
  mouseDown: false,
  joyMoveX: 0,
  joyMoveY: 0,
  joyAimX: 0,
  joyAimY: 0,
  joyAimActive: false
};

export function resetCombatInput() {
  cInput.keys = {};
  cInput.mouseDown = false;
  cInput.joyMoveX = 0;
  cInput.joyMoveY = 0;
  cInput.joyAimX = 0;
  cInput.joyAimY = 0;
  cInput.joyAimActive = false;
}

// ============================================================================
// SAFE NUMERIC & STORAGE PRIMITIVES (WEBVIEW / QUOTA / CORRUPTION RESILIENT)
// ============================================================================
export const rand = (a = 1, b = 0) => Math.random() * (a - b) + b;
export const irand = (a, b) => Math.floor(rand(a, b + 1));
export const pick = a => (Array.isArray(a) && a.length ? a[irand(0, a.length - 1)] : undefined);

export function safeNum(v, fallback = 0) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp(v, a, b) {
  const lo = safeNum(a, 0);
  const hi = safeNum(b, lo);
  const val = safeNum(v, lo);
  return Math.max(lo, Math.min(hi, val));
}

export function clampInt(v, min, max, fallback = min) {
  return Math.round(clamp(safeNum(v, fallback), min, max));
}

export function clampResource(v) {
  return clampInt(v, RESOURCE_MIN, RESOURCE_MAX, 0);
}

export function uid(prefix = 'id') {
  return prefix + '-' + Math.random().toString(36).slice(2, 9);
}

export function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw.length) return fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function getLocalStorageSafe() {
  try {
    if (typeof localStorage === 'undefined' || localStorage === null) {
      state.storageStatus = 'UNAVAILABLE';
      return null;
    }
    return localStorage;
  } catch (_) {
    state.storageStatus = 'BLOCKED';
    return null;
  }
}

function isQuotaError(err) {
  if (!err) return false;
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
}

export function safeStorageGet(key) {
  const ls = getLocalStorageSafe();
  if (!ls) return { ok: false, value: null, error: state.storageStatus };
  try {
    const value = ls.getItem(key);
    state.storageStatus = 'OK';
    return { ok: true, value, error: null };
  } catch (err) {
    state.storageStatus = 'BLOCKED';
    return { ok: false, value: null, error: err?.name || 'STORAGE_READ_ERROR' };
  }
}

export function safeStorageSet(key, value) {
  const ls = getLocalStorageSafe();
  if (!ls) return { ok: false, quotaExceeded: false, error: state.storageStatus };
  try {
    ls.setItem(key, String(value));
    state.storageStatus = 'OK';
    return { ok: true, quotaExceeded: false, error: null };
  } catch (err) {
    const quota = isQuotaError(err);
    state.storageStatus = quota ? 'QUOTA_EXCEEDED' : 'BLOCKED';
    return { ok: false, quotaExceeded: quota, error: err?.name || 'STORAGE_WRITE_ERROR' };
  }
}

export function safeStorageRemove(key) {
  const ls = getLocalStorageSafe();
  if (!ls) return { ok: false, error: state.storageStatus };
  try {
    ls.removeItem(key);
    return { ok: true, error: null };
  } catch (err) {
    state.storageStatus = 'BLOCKED';
    return { ok: false, error: err?.name || 'STORAGE_REMOVE_ERROR' };
  }
}

export function loadPrefs() {
  const res = safeStorageGet(STORAGE_KEYS.PREFS);
  if (!res.ok || !res.value) return { muted: false };
  const parsed = safeJsonParse(res.value, null);
  if (!parsed || typeof parsed !== 'object' || parsed.namespace !== APP_STORAGE_NAMESPACE) {
    return { muted: false };
  }
  return {
    muted: Boolean(parsed.muted)
  };
}

export function savePrefs(partial = {}) {
  const current = loadPrefs();
  const payload = {
    namespace: APP_STORAGE_NAMESPACE,
    schemaVersion: 1,
    muted: partial.muted !== undefined ? Boolean(partial.muted) : current.muted
  };
  return safeStorageSet(STORAGE_KEYS.PREFS, JSON.stringify(payload));
}

// ============================================================================
// DECOUPLED UI LOG / TOAST HOOKS (ZERO DIRECT DOM COUPLING IN STATE)
// ============================================================================
let stateUiHooks = {
  onLog: null,
  onToast: null
};

export function registerStateUiHooks(hooks = {}) {
  stateUiHooks = { ...stateUiHooks, ...hooks };
}

export function log(msg) {
  if (msg == null || msg === '') return;
  const text = String(msg);
  state.logLines.unshift(text);
  if (state.logLines.length > 40) state.logLines.pop();
  if (typeof stateUiHooks.onLog === 'function') {
    stateUiHooks.onLog(text, state.logLines);
  }
}

export function showCycleToast(msg) {
  if (!msg) return;
  const text = String(msg);
  state.lastToast = text;
  log(text);
  if (typeof stateUiHooks.onToast === 'function') {
    stateUiHooks.onToast(text);
  }
}
