// ============================================================================
// SHARED MUTABLE STATE, INPUT BUFFER, UTIL & LOGGING
// ============================================================================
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
  animTime: 0,
  chosenDifficulty: 'NORMAL',
  jumpTrails: [],
  enemyTurnPaused: false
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

// ============================================================================
// UTIL & RNG
// ============================================================================
export const rand = (a = 1, b = 0) => Math.random() * (a - b) + b;
export const irand = (a, b) => Math.floor(rand(a, b + 1));
export const pick = a => a[irand(0, a.length - 1)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function uid(prefix = 'id') {
  return prefix + '-' + Math.random().toString(36).slice(2, 9);
}

export function log(msg) {
  state.logLines.unshift(msg);
  if (state.logLines.length > 40) state.logLines.pop();
  if (typeof document !== 'undefined') {
    const el = document.getElementById('log');
    if (el) el.innerHTML = state.logLines.map(l => `<div>${l}</div>`).join('');
  }
}

export function showCycleToast(msg) {
  if (!msg) return;
  log(msg);
  if (typeof document !== 'undefined') {
    const toast = document.getElementById('cycleToast');
    if (toast) {
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toast._timer);
      toast._timer = setTimeout(() => toast.classList.remove('show'), 2200);
    }
  }
}
