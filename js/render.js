// ============================================================================
// CANVAS RENDERING (GALAXY, PLANET, DOCTRINE, COMBAT SPRITES) & SIDE INSPECTOR
// ============================================================================
import {
  state, cInput, resetCombatInput, clamp, log,
  registerStateUiHooks, loadPrefs, savePrefs
} from './state.js';
import {
  SHIP_TYPES, REG_TYPES, SECTOR_TYPES, BUILDING_TYPES, DOCTRINES,
  PLANET_THEMES, ARENA_W, ARENA_H
} from './data.js';
import { sfx } from './audio.js';
import {
  hasDoctrine, playerFactionCfg, transportCapacity, getRegCost,
  canAfford, findPlanet, fleetPower, armyPower, getFleetsAt,
  summarizeShipsCompact, summarizeShips, selectAllUnitsForCurrent,
  summarizeRegs, summarizeRegsCompact, fleetCargoRegs, ownerBadgeClass,
  fleetRepairCost, armyRepairCost, transportFreeSlots,
  refreshIncome, refreshSystemIntel
} from './economy.js';
import {
  createCampaign, unlockDoctrine, repairFleet, repairArmy, assignFleetCommander,
  assignArmyCommander, mergePlayerFleets, moveFleet, moveArmy, buildShip,
  toggleBlockade, bombard, dropForces, embarkForces, buildSectorStructure,
  recruit, endGalacticTurn, registerStrategyHooks, loadCampaign, saveCampaign
} from './strategy.js';
import {
  combatCamTransform, getUnitActiveInfo, startNavalCombat, startGroundCombat,
  updateCombat, autoResolveCombat, triggerCombatDash, cycleHotSwap,
  hotSwapUnit, triggerGroundOrderAtScreen, resizeCombatCanvas,
  groundFormationOffset, registerCombatHooks, combatLog, runHeadless,
  runBalanceTests
} from './combat.js';

// Deterministic starfield & foreground twinkle layers (generated once, zero per-tick noise)
function makeDetRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const _starRng = makeDetRand(0xA57A1F);
const STARS = Array.from({ length: 160 }, () => ({
  x: _starRng(),
  y: _starRng(),
  r: _starRng() * 1.45 + 0.35,
  a: _starRng() * 0.58 + 0.22,
  speed: _starRng() * 0.9 + 0.25,
  tint: _starRng()
}));

const TWINKLE_STARS = Array.from({ length: 28 }, (_, i) => ({
  x: _starRng(),
  y: _starRng(),
  r: _starRng() * 1.5 + 0.8,
  phase: i * 1.37 + _starRng() * 6.28,
  speed: 1.4 + _starRng() * 1.8,
  color: i % 3 === 0 ? '#bae6fd' : i % 5 === 0 ? '#fde68a' : '#f8fafc'
}));

const MAX_DPR = 2;
const MAX_RENDER_PARTICLES = 120;
const MAX_RENDER_TRACERS = 40;
const MAX_RENDER_SHOCKWAVES = 18;
const MAX_RENDER_TICKS = 24;

function getCanvasDpr() {
  if (typeof window === 'undefined') return 1;
  return clamp(window.devicePixelRatio || 1, 1, MAX_DPR);
}

function createOffscreenCanvas(w, h) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = typeof c.getContext === 'function' ? c.getContext('2d') : null;
  if (!ctx) return null;
  return { canvas: c, ctx };
}

const mapCanvasState = { cssW: 0, cssH: 0, dpr: 1, parX: 0, parY: 0 };
const mapBgCache = { key: '', canvas: null, pad: 28 };
const planetSphereCache = { key: '', canvas: null, size: 0 };
const battleBgCache = { key: '', canvas: null, scale: 1 };

const combatVfx = {
  ref: null,
  lastTime: 0,
  lastFloatCount: 0,
  unitSnap: new Map(),
  objSnap: new Map(),
  tracers: [],
  shockwaves: [],
  ticks: []
};

const FACTION_PALETTE = {
  P: {
    main: '#38bdf8',
    bright: '#bae6fd',
    deep: '#0c4a6e',
    halo: 'rgba(56, 189, 248, 0.24)',
    lane: 'rgba(56, 189, 248, 0.42)',
    pillBg: 'rgba(4, 15, 34, 0.92)'
  },
  E: {
    main: '#fb7185',
    bright: '#fecdd3',
    deep: '#881337',
    halo: 'rgba(251, 113, 133, 0.24)',
    lane: 'rgba(251, 113, 133, 0.36)',
    pillBg: 'rgba(28, 7, 18, 0.92)'
  },
  C: {
    main: '#fbbf24',
    bright: '#fef3c7',
    deep: '#78350f',
    halo: 'rgba(251, 191, 36, 0.28)',
    lane: 'rgba(251, 191, 36, 0.46)',
    pillBg: 'rgba(28, 19, 6, 0.92)'
  },
  N: {
    main: '#94a3b8',
    bright: '#e2e8f0',
    deep: '#334155',
    halo: 'rgba(148, 163, 184, 0.16)',
    lane: 'rgba(148, 163, 184, 0.22)',
    pillBg: 'rgba(10, 17, 34, 0.9)'
  },
  UNKNOWN: {
    main: '#475569',
    bright: '#94a3b8',
    deep: '#1e293b',
    halo: 'rgba(71, 85, 105, 0.15)',
    lane: 'rgba(100, 116, 139, 0.18)',
    pillBg: 'rgba(8, 13, 26, 0.88)'
  }
};

function getOwnerPalette(owner, intel = 'VISIBLE') {
  if (intel === 'UNKNOWN') return FACTION_PALETTE.UNKNOWN;
  return FACTION_PALETTE[owner] || FACTION_PALETTE.N;
}

// ============================================================================
// SCI-FI UNIT SPRITES
// ============================================================================
function spriteFaction(side) {
  return side === 'P'
    ? { glow: '#38d9ff', trim: '#9beeff', dark: '#12344a', hull: '#315b73' }
    : { glow: '#ff536f', trim: '#ffb0bd', dark: '#491b2b', hull: '#743044' };
}

function spritePolygon(ctx, pts, fill, stroke = '#07111f', line = 1.5) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = line;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function spriteDetailLine(ctx, x1, y1, x2, y2, color, width = 1, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'square';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function spriteRivet(ctx, x, y, radius, color) {
  ctx.save();
  ctx.fillStyle = '#07111a';
  ctx.beginPath();
  ctx.arc(x, y, radius * 1.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x - radius * 0.2, y - radius * 0.2, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function spriteVent(ctx, x, y, w, h, color, count = 3) {
  ctx.save();
  ctx.fillStyle = 'rgba(3,10,18,.78)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.65, h * 0.12);
  for (let i = 1; i <= count; i++) {
    const xx = x + w * i / (count + 1);
    ctx.beginPath();
    ctx.moveTo(xx, y + h * 0.18);
    ctx.lineTo(xx, y + h * 0.82);
    ctx.stroke();
  }
  ctx.restore();
}

function spriteArmorPanel(ctx, pts, fill, edge) {
  spritePolygon(ctx, pts, fill, 'rgba(4,12,22,.9)', 0.9);
  ctx.save();
  ctx.strokeStyle = edge;
  ctx.globalAlpha = 0.58;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * 0.88 + pts[1][0] * 0.12, pts[0][1] * 0.88 + pts[1][1] * 0.12);
  ctx.lineTo(pts[1][0] * 0.72 + pts[2][0] * 0.28, pts[1][1] * 0.72 + pts[2][1] * 0.28);
  ctx.stroke();
  ctx.restore();
}

export function drawNavalSprite(ctx, u) {
  const f = spriteFaction(u.side), r = u.radius, type = u.ship?.type || 'CORVETTE';
  ctx.save();
  // Lightweight layered thruster bloom (no per-frame blur filters)
  ctx.fillStyle = f.glow;
  ctx.globalAlpha = 0.22;
  for (const yy of [-r * 0.34, r * 0.34]) {
    ctx.beginPath();
    ctx.moveTo(-r * 0.68, yy - r * 0.2);
    ctx.lineTo(-r * 1.62, yy - r * 0.3);
    ctx.lineTo(-r * 1.62, yy + r * 0.3);
    ctx.lineTo(-r * 0.68, yy + r * 0.2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 0.78;
  for (const yy of [-r * 0.34, r * 0.34]) {
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, yy - r * 0.12);
    ctx.lineTo(-r * 1.48, yy - r * 0.22);
    ctx.lineTo(-r * 1.48, yy + r * 0.22);
    ctx.lineTo(-r * 0.72, yy + r * 0.12);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (type === 'CARRIER') {
    spritePolygon(ctx, [[-r * 1.12, -r * 0.52], [-r * 0.48, -r * 0.9], [r * 0.88, -r * 0.72], [r * 1.25, 0], [r * 0.88, r * 0.72], [-r * 0.48, r * 0.9], [-r * 1.12, r * 0.52]], f.dark);
    spritePolygon(ctx, [[-r * 0.68, -r * 0.57], [r * 0.72, -r * 0.48], [r * 1.02, 0], [r * 0.72, r * 0.48], [-r * 0.68, r * 0.57]], f.hull);
    ctx.fillStyle = '#091827';
    ctx.fillRect(-r * 0.55, -r * 0.27, r * 1.45, r * 0.54);
    ctx.strokeStyle = f.trim;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(-r * 0.55, -r * 0.27, r * 1.45, r * 0.54);
    for (let i = 0; i < 4; i++) { ctx.fillStyle = f.glow; ctx.fillRect(-r * 0.38 + i * r * 0.34, -r * 0.16, r * 0.18, r * 0.32); }
    spritePolygon(ctx, [[-r * 0.18, -r * 0.25], [r * 0.28, -r * 0.25], [r * 0.48, 0], [r * 0.28, r * 0.25], [-r * 0.18, r * 0.25]], '#a8d5e5');
    ctx.strokeStyle = f.glow;
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, 0);
    ctx.lineTo(r * 0.82, 0);
    ctx.stroke();
  } else if (type === 'CRUISER') {
    spritePolygon(ctx, [[-r * 1.12, -r * 0.58], [-r * 0.38, -r * 0.92], [r * 0.88, -r * 0.66], [r * 1.28, 0], [r * 0.88, r * 0.66], [-r * 0.38, r * 0.92], [-r * 1.12, r * 0.58]], f.dark);
    spritePolygon(ctx, [[-r * 0.82, -r * 0.48], [r * 0.72, -r * 0.5], [r * 1.08, 0], [r * 0.72, r * 0.5], [-r * 0.82, r * 0.48], [-r * 0.5, 0]], f.hull);
    spritePolygon(ctx, [[-r * 0.2, -r * 0.62], [r * 0.48, -r * 0.42], [r * 0.72, 0], [r * 0.48, r * 0.42], [-r * 0.2, r * 0.62], [-r * 0.42, 0]], '#7f9eaf');
    for (const yy of [-r * 0.66, r * 0.66]) { ctx.fillStyle = f.trim; ctx.fillRect(-r * 0.1, yy - r * 0.08, r * 0.72, r * 0.16); }
    ctx.fillStyle = f.glow;
    ctx.fillRect(r * 0.58, -r * 0.09, r * 0.48, r * 0.18);
  } else if (type === 'TRANSPORT') {
    spritePolygon(ctx, [[-r * 1.05, -r * 0.62], [-r * 0.52, -r * 0.82], [r * 0.86, -r * 0.58], [r * 1.12, 0], [r * 0.86, r * 0.58], [-r * 0.52, r * 0.82], [-r * 1.05, r * 0.62]], f.dark);
    spritePolygon(ctx, [[-r * 0.78, -r * 0.5], [r * 0.7, -r * 0.44], [r * 0.96, 0], [r * 0.7, r * 0.44], [-r * 0.78, r * 0.5]], f.hull);
    ctx.fillStyle = '#0b1c2a';
    ctx.fillRect(-r * 0.38, -r * 0.29, r * 0.92, r * 0.58);
    ctx.strokeStyle = f.trim;
    ctx.lineWidth = 1;
    ctx.strokeRect(-r * 0.38, -r * 0.29, r * 0.92, r * 0.58);
    for (let i = 0; i < 3; i++) { ctx.fillStyle = f.glow; ctx.fillRect(-r * 0.22 + i * r * 0.25, -r * 0.12, r * 0.1, r * 0.24); }
  } else if (type === 'INTERDICTOR') {
    spritePolygon(ctx, [[-r * 0.9, -r * 0.34], [r * 0.3, -r * 0.4], [r * 0.9, 0], [r * 0.3, r * 0.4], [-r * 0.9, r * 0.34], [-r * 0.5, 0]], f.hull);
    ctx.strokeStyle = f.glow;
    ctx.lineWidth = Math.max(1, r * 0.09);
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.ellipse(r * 0.55, 0, r * 0.34, r * 0.62, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.ellipse(r * 0.55, 0, r * 0.55, r * 0.95, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = f.glow;
    ctx.fillRect(r * 0.45, -r * 0.08, r * 0.2, r * 0.16);
  } else {
    spritePolygon(ctx, [[-r * 1.05, -r * 0.55], [-r * 0.25, -r * 0.92], [r * 0.72, -r * 0.62], [r * 1.22, 0], [r * 0.72, r * 0.62], [-r * 0.25, r * 0.92], [-r * 1.05, r * 0.55], [-r * 0.62, 0]], f.dark);
    spritePolygon(ctx, [[-r * 0.7, -r * 0.42], [r * 0.58, -r * 0.43], [r * 1.02, 0], [r * 0.58, r * 0.43], [-r * 0.7, r * 0.42], [-r * 0.38, 0]], f.hull);
    for (const yy of [-r * 0.56, r * 0.56]) {
      ctx.fillStyle = '#101f30';
      ctx.fillRect(-r * 0.25, yy - r * 0.13, r * 0.58, r * 0.26);
      ctx.fillStyle = f.trim;
      ctx.fillRect(-r * 0.05, yy - r * 0.06, r * 0.25, r * 0.12);
    }
    ctx.fillStyle = f.glow;
    ctx.fillRect(r * 0.48, -r * 0.1, r * 0.46, r * 0.2);
  }

  ctx.save();
  spriteDetailLine(ctx, -r * 0.62, -r * 0.34, r * 0.48, -r * 0.34, '#b8d4df', Math.max(0.7, r * 0.035), 0.52);
  spriteDetailLine(ctx, -r * 0.62, r * 0.34, r * 0.48, r * 0.34, '#b8d4df', Math.max(0.7, r * 0.035), 0.52);
  spriteDetailLine(ctx, -r * 0.34, -r * 0.4, -r * 0.12, -r * 0.18, f.trim, Math.max(0.7, r * 0.035), 0.8);
  spriteDetailLine(ctx, -r * 0.34, r * 0.4, -r * 0.12, r * 0.18, f.trim, Math.max(0.7, r * 0.035), 0.8);
  spriteVent(ctx, -r * 0.48, -r * 0.12, r * 0.3, r * 0.24, '#91aab8', 3);
  spriteVent(ctx, r * 0.58, -r * 0.23, r * 0.22, r * 0.12, f.trim, 2);
  spriteVent(ctx, r * 0.58, r * 0.11, r * 0.22, r * 0.12, f.trim, 2);
  for (const yy of [-r * 0.48, r * 0.48]) {
    for (const xx of [-r * 0.62, -r * 0.18, r * 0.3]) spriteRivet(ctx, xx, yy, Math.max(0.65, r * 0.025), f.trim);
  }
  spriteArmorPanel(ctx, [[-r * 0.12, -r * 0.2], [r * 0.18, -r * 0.27], [r * 0.42, -r * 0.12], [r * 0.22, -r * 0.06]], '#8da5b1', f.trim);
  ctx.strokeStyle = f.trim;
  ctx.lineWidth = Math.max(0.8, r * 0.035);
  ctx.beginPath();
  ctx.moveTo(-r * 0.42, 0);
  ctx.lineTo(-r * 0.55, -r * 0.18);
  ctx.lineTo(-r * 0.55, -r * 0.34);
  ctx.stroke();
  ctx.fillStyle = f.glow;
  ctx.fillRect(-r * 0.59, -r * 0.39, r * 0.08, r * 0.08);
  ctx.fillStyle = '#d5b65a';
  ctx.globalAlpha = 0.9;
  for (let i = 0; i < 3; i++) ctx.fillRect(r * 0.78 + i * r * 0.055, -r * 0.055, r * 0.028, r * 0.11);
  ctx.restore();

  ctx.fillStyle = f.glow;
  ctx.globalAlpha = 0.28;
  ctx.beginPath();
  ctx.ellipse(r * 0.24, 0, r * 0.27, r * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.ellipse(r * 0.24, 0, r * 0.19, r * 0.12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(220,245,255,.58)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(-r * 0.48, -r * 0.25);
  ctx.lineTo(r * 0.38, -r * 0.25);
  ctx.moveTo(-r * 0.48, r * 0.25);
  ctx.lineTo(r * 0.38, r * 0.25);
  ctx.stroke();
  ctx.restore();
}

export function drawGroundSprite(ctx, u) {
  const f = spriteFaction(u.side), r = u.radius, type = u.reg?.type || 'INFANTRY';
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.42)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.62, r * 0.95, r * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = f.glow;
  ctx.globalAlpha = 0.12;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  if (type === 'MECH') {
    spritePolygon(ctx, [[-r * 0.48, -r * 0.5], [0, -r * 0.78], [r * 0.48, -r * 0.5], [r * 0.38, r * 0.2], [r * 0.2, r * 0.42], [-r * 0.2, r * 0.42], [-r * 0.38, r * 0.2]], f.hull);
    spritePolygon(ctx, [[-r * 0.68, -r * 0.42], [-r * 0.25, -r * 0.62], [-r * 0.12, -r * 0.2], [-r * 0.55, r * 0.02]], f.dark);
    spritePolygon(ctx, [[r * 0.25, -r * 0.62], [r * 0.68, -r * 0.42], [r * 0.55, r * 0.02], [r * 0.12, -r * 0.2]], f.dark);
    ctx.fillStyle = f.glow;
    ctx.beginPath();
    ctx.arc(0, -r * 0.12, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    spritePolygon(ctx, [[r * 0.32, -r * 0.18], [r * 0.92, -r * 0.28], [r * 1.02, r * 0.02], [r * 0.35, r * 0.12]], '#718b9c');
    ctx.fillStyle = '#172a3a';
    ctx.fillRect(-r * 0.34, r * 0.28, r * 0.25, r * 0.52);
    ctx.fillRect(r * 0.1, r * 0.28, r * 0.25, r * 0.52);
    ctx.fillStyle = f.trim;
    ctx.fillRect(-r * 0.28, r * 0.66, r * 0.17, r * 0.12);
    ctx.fillRect(r * 0.12, r * 0.66, r * 0.17, r * 0.12);
  } else if (type === 'ARTILLERY') {
    ctx.fillStyle = f.dark;
    ctx.fillRect(-r * 0.92, r * 0.12, r * 1.82, r * 0.48);
    ctx.fillStyle = '#172b3c';
    ctx.fillRect(-r * 0.78, r * 0.2, r * 1.55, r * 0.28);
    for (let x = -3; x <= 3; x++) { ctx.fillStyle = f.trim; ctx.beginPath(); ctx.arc(x * r * 0.22, r * 0.34, r * 0.07, 0, Math.PI * 2); ctx.fill(); }
    spritePolygon(ctx, [[-r * 0.55, -r * 0.32], [r * 0.32, -r * 0.38], [r * 0.55, r * 0.18], [-r * 0.68, r * 0.18]], f.hull);
    ctx.fillStyle = '#9cb4c2';
    ctx.fillRect(r * 0.02, -r * 0.48, r * 1.02, r * 0.16);
    ctx.fillStyle = f.glow;
    ctx.fillRect(r * 0.78, -r * 0.52, r * 0.24, r * 0.24);
    ctx.strokeStyle = f.trim;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, -r * 0.1);
    ctx.lineTo(-r * 1.08, -r * 0.38);
    ctx.moveTo(-r * 0.72, r * 0.1);
    ctx.lineTo(-r * 1.08, r * 0.38);
    ctx.stroke();
  } else if (type === 'SKIRMISHER') {
    spritePolygon(ctx, [[-r * 0.45, -r * 0.58], [r * 0.12, -r * 0.72], [r * 0.48, -r * 0.24], [r * 0.34, r * 0.48], [-r * 0.28, r * 0.52], [-r * 0.52, -r * 0.05]], f.hull);
    ctx.fillStyle = '#101f30';
    ctx.beginPath();
    ctx.ellipse(r * 0.02, -r * 0.48, r * 0.28, r * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = f.glow;
    ctx.fillRect(r * 0.08, -r * 0.52, r * 0.22, r * 0.09);
    ctx.strokeStyle = f.trim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r * 0.3, -r * 0.12);
    ctx.lineTo(r * 0.92, -r * 0.3);
    ctx.moveTo(r * 0.26, r * 0.08);
    ctx.lineTo(r * 0.82, r * 0.28);
    ctx.stroke();
    ctx.fillStyle = f.dark;
    ctx.fillRect(-r * 0.42, r * 0.35, r * 0.22, r * 0.42);
    ctx.fillRect(r * 0.12, r * 0.35, r * 0.22, r * 0.42);
  } else {
    ctx.fillStyle = f.dark;
    ctx.fillRect(-r * 0.4, -r * 0.05, r * 0.8, r * 0.78);
    ctx.fillStyle = f.hull;
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.38, r * 0.43, r * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0a1927';
    ctx.beginPath();
    ctx.ellipse(r * 0.08, -r * 0.39, r * 0.29, r * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = f.glow;
    ctx.fillRect(r * 0.12, -r * 0.43, r * 0.22, r * 0.08);
    ctx.fillStyle = '#9cb5c5';
    ctx.fillRect(r * 0.32, -r * 0.08, r * 0.18, r * 0.42);
    ctx.fillStyle = f.trim;
    ctx.fillRect(r * 0.36, -r * 0.16, r * 0.7, r * 0.1);
    ctx.fillStyle = f.dark;
    ctx.fillRect(-r * 0.32, r * 0.55, r * 0.22, r * 0.36);
    ctx.fillRect(r * 0.1, r * 0.55, r * 0.22, r * 0.36);
    ctx.fillStyle = f.glow;
    ctx.fillRect(-r * 0.48, r * 0.02, r * 0.12, r * 0.28);
  }


  ctx.save();
  if (type === 'MECH') {
    spriteArmorPanel(ctx, [[-r * 0.3, -r * 0.36], [0, -r * 0.53], [r * 0.3, -r * 0.36], [r * 0.22, -r * 0.12], [-r * 0.22, -r * 0.12]], '#7893a2', f.trim);
    spriteVent(ctx, -r * 0.48, -r * 0.02, r * 0.22, r * 0.18, '#a8bac4', 2);
    spriteVent(ctx, r * 0.27, -r * 0.02, r * 0.22, r * 0.18, '#a8bac4', 2);
    for (const x of [-r * 0.47, r * 0.47]) spriteRivet(ctx, x, -r * 0.34, Math.max(0.7, r * 0.035), f.trim);
    spriteDetailLine(ctx, -r * 0.18, r * 0.36, -r * 0.18, r * 0.72, '#b5c6cf', Math.max(0.8, r * 0.04), 0.8);
    spriteDetailLine(ctx, r * 0.18, r * 0.36, r * 0.18, r * 0.72, '#b5c6cf', Math.max(0.8, r * 0.04), 0.8);
    ctx.fillStyle = '#d0a94f';
    ctx.fillRect(-r * 0.1, r * 0.31, r * 0.2, r * 0.08);
  } else if (type === 'ARTILLERY') {
    spriteArmorPanel(ctx, [[-r * 0.52, -r * 0.22], [-r * 0.22, -r * 0.34], [r * 0.3, -r * 0.3], [r * 0.48, r * 0.05], [-r * 0.42, r * 0.08]], '#8298a5', f.trim);
    spriteVent(ctx, -r * 0.62, r * 0.2, r * 0.35, r * 0.18, '#9fb2bd', 3);
    spriteVent(ctx, r * 0.18, r * 0.2, r * 0.35, r * 0.18, '#9fb2bd', 3);
    for (const x of [-r * 0.72, -r * 0.42, r * 0.38, r * 0.68]) spriteRivet(ctx, x, r * 0.17, Math.max(0.7, r * 0.03), f.trim);
    ctx.fillStyle = '#d1ad54';
    ctx.fillRect(-r * 0.08, -r * 0.55, r * 0.16, r * 0.07);
  } else if (type === 'SKIRMISHER') {
    spriteArmorPanel(ctx, [[-r * 0.28, -r * 0.3], [r * 0.05, -r * 0.53], [r * 0.3, -r * 0.27], [r * 0.18, r * 0.03], [-r * 0.2, r * 0.02]], '#91a6b2', f.trim);
    spriteVent(ctx, -r * 0.34, r * 0.08, r * 0.2, r * 0.13, '#9fb3bf', 2);
    for (const x of [-r * 0.34, r * 0.32]) spriteRivet(ctx, x, -r * 0.12, Math.max(0.65, r * 0.028), f.trim);
    ctx.fillStyle = '#d2ad53';
    ctx.fillRect(-r * 0.08, r * 0.22, r * 0.16, r * 0.07);
  } else {
    spriteArmorPanel(ctx, [[-r * 0.28, -r * 0.1], [r * 0.02, -r * 0.28], [r * 0.3, -r * 0.08], [r * 0.2, r * 0.18], [-r * 0.2, r * 0.18]], '#8199a7', f.trim);
    spriteVent(ctx, -r * 0.3, r * 0.16, r * 0.2, r * 0.16, '#9fb3bf', 2);
    spriteRivet(ctx, -r * 0.29, -r * 0.05, Math.max(0.65, r * 0.03), f.trim);
    spriteRivet(ctx, r * 0.28, -r * 0.05, Math.max(0.65, r * 0.03), f.trim);
    ctx.fillStyle = '#172b3b';
    ctx.fillRect(-r * 0.52, -r * 0.12, r * 0.16, r * 0.48);
    ctx.fillStyle = f.glow;
    ctx.fillRect(-r * 0.5, -r * 0.04, r * 0.12, r * 0.08);
    ctx.fillStyle = '#d2ad53';
    ctx.fillRect(-r * 0.12, r * 0.28, r * 0.24, r * 0.07);
  }
  ctx.restore();

  ctx.strokeStyle = f.trim;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-r * 0.28, r * 0.12);
  ctx.lineTo(r * 0.18, r * 0.12);
  ctx.stroke();
  ctx.restore();
}

function paintStaticBattlefieldBase(c, battle) {
  const naval = battle.kind === 'NAVAL';
  const seedOffset = (battle.layoutSeed || 0) * 0.000173;
  const hash = n => {
    const v = Math.sin(n * 127.1 + 311.7 + seedOffset) * 43758.5453;
    return v - Math.floor(v);
  };

  c.save();
  c.fillStyle = naval ? 'rgba(6, 12, 26, 0.96)' : (battle.theme ? battle.theme.fill : 'rgba(14, 24, 38, 0.96)');
  c.fillRect(0, 0, ARENA_W, ARENA_H);

  // Subtle tactical grid (baked into offscreen cache)
  c.strokeStyle = 'rgba(56, 189, 248, 0.065)';
  c.lineWidth = 1;
  c.beginPath();
  for (let gx = 0; gx <= ARENA_W; gx += 70) {
    c.moveTo(gx, 0);
    c.lineTo(gx, ARENA_H);
  }
  for (let gy = 0; gy <= ARENA_H; gy += 70) {
    c.moveTo(0, gy);
    c.lineTo(ARENA_W, gy);
  }
  c.stroke();

  if (naval) {
    const clouds = [
      [420, 330, 440, 'rgba(23, 84, 152, 0.22)'],
      [1420, 760, 540, 'rgba(91, 35, 118, 0.16)'],
      [2350, 380, 480, 'rgba(20, 114, 138, 0.18)'],
      [1260, 260, 360, 'rgba(56, 189, 248, 0.09)']
    ];
    for (const [x, y, r, col] of clouds) {
      const g = c.createRadialGradient(x, y, 10, x, y, r);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 190; i++) {
      const x = hash(i + 11) * ARENA_W, y = hash(i + 701) * ARENA_H;
      const r = 0.45 + hash(i + 1401) * 1.45;
      c.globalAlpha = 0.22 + hash(i + 1901) * 0.58;
      c.fillStyle = i % 9 === 0 ? '#8bdcff' : i % 17 === 0 ? '#fde68a' : '#dbeafe';
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
      if (i % 31 === 0) {
        c.globalAlpha = 0.18;
        c.fillRect(x - 7, y, 14, 1);
        c.fillRect(x, y - 7, 1, 14);
      }
    }
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(104, 157, 197, 0.13)';
    c.lineWidth = 2;
    c.setLineDash([18, 24]);
    c.beginPath();
    c.ellipse(ARENA_W * 0.5, ARENA_H * 0.5, ARENA_W * 0.42, ARENA_H * 0.34, -0.16, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    for (let i = 0; i < 7; i++) {
      const x = 180 + hash(i + 2400) * (ARENA_W - 360);
      const y = 90 + hash(i + 2500) * (ARENA_H - 180);
      const a = hash(i + 2600) * Math.PI;
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.globalAlpha = 0.22;
      c.fillStyle = '#64748b';
      c.beginPath();
      c.moveTo(-24, -7);
      c.lineTo(17, -9);
      c.lineTo(30, 0);
      c.lineTo(12, 8);
      c.lineTo(-22, 6);
      c.closePath();
      c.fill();
      c.strokeStyle = '#94a3b8';
      c.lineWidth = 1;
      c.stroke();
      c.restore();
    }
  } else {
    const theme = battle.theme || { biome: 'BARREN', ground: '#53606b', accent: '#aab8c2', haze: 'rgba(119,147,166,0.15)' };
    const biome = theme.biome || 'BARREN';
    const ground = theme.ground || '#53606b', accent = theme.accent || '#aab8c2';
    const g = c.createLinearGradient(0, 0, ARENA_W, ARENA_H);
    g.addColorStop(0, theme.haze || 'rgba(120,139,151,0.12)');
    g.addColorStop(0.48, 'rgba(12,22,34,0.02)');
    g.addColorStop(1, 'rgba(0,0,0,0.28)');
    c.fillStyle = g;
    c.fillRect(0, 0, ARENA_W, ARENA_H);
    c.globalAlpha = 0.18;
    c.fillStyle = ground;
    c.fillRect(0, 0, ARENA_W, ARENA_H);
    c.globalAlpha = 1;
    for (let i = 0; i < 22; i++) {
      const x = hash(i + 3100) * ARENA_W, y = hash(i + 3200) * ARENA_H, r = 35 + hash(i + 3300) * 105;
      c.globalAlpha = 0.07 + hash(i + 3400) * 0.07;
      c.fillStyle = i % 2 ? accent : ground;
      c.beginPath();
      c.ellipse(x, y, r, r * (0.28 + hash(i + 3500) * 0.25), hash(i + 3600) * Math.PI, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 0.20;
      c.strokeStyle = accent;
      c.lineWidth = 1;
      c.beginPath();
      c.ellipse(x, y, r * 0.72, r * 0.2, 0, 0, Math.PI * 2);
      c.stroke();
    }
    c.globalAlpha = 0.20;
    c.strokeStyle = accent;
    c.lineWidth = 1;
    for (let i = 0; i < 34; i++) {
      const x = hash(i + 3700) * ARENA_W, y = hash(i + 3800) * ARENA_H, len = 10 + hash(i + 3900) * 42;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + len, y + (hash(i + 4000) - 0.5) * 12);
      c.stroke();
    }
    c.globalAlpha = 1;

    if (biome === 'DESERT' || biome === 'BARREN') {
      c.globalAlpha = 0.13;
      c.strokeStyle = accent;
      c.lineWidth = 3;
      for (let i = 0; i < 9; i++) {
        const y = 70 + i * 94 + hash(i + 5100) * 28;
        c.beginPath();
        c.moveTo(0, y);
        c.bezierCurveTo(ARENA_W * 0.28, y - 35, ARENA_W * 0.62, y + 42, ARENA_W, y - 12);
        c.stroke();
      }
    } else if (biome === 'ICE') {
      c.globalAlpha = 0.18;
      c.strokeStyle = '#d9f5ff';
      c.lineWidth = 2;
      for (let i = 0; i < 24; i++) {
        const x = hash(i + 5200) * ARENA_W, y = hash(i + 5300) * ARENA_H;
        c.beginPath();
        c.moveTo(x - 24, y - 9);
        c.lineTo(x, y);
        c.lineTo(x + 38, y + 16);
        c.stroke();
      }
    } else if (biome === 'JUNGLE') {
      c.globalAlpha = 0.12;
      c.fillStyle = '#092d24';
      for (let i = 0; i < 65; i++) {
        const x = hash(i + 5400) * ARENA_W, y = hash(i + 5500) * ARENA_H, r = 8 + hash(i + 5600) * 19;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    } else if (biome === 'INDUSTRIAL' || biome === 'URBAN') {
      c.globalAlpha = 0.13;
      c.strokeStyle = accent;
      c.lineWidth = 2;
      for (let i = 0; i < 20; i++) {
        const x = hash(i + 5700) * ARENA_W, y = hash(i + 5800) * ARENA_H, rw = 28 + hash(i + 5900) * 70, rh = 16 + hash(i + 6000) * 35;
        c.strokeRect(x, y, rw, rh);
      }
    } else if (biome === 'VOLCANIC') {
      c.globalAlpha = 0.22;
      c.strokeStyle = '#ff7138';
      c.lineWidth = 2.5;
      for (let i = 0; i < 15; i++) {
        const x = hash(i + 6100) * ARENA_W, y = hash(i + 6200) * ARENA_H;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + 18, y + 14);
        c.lineTo(x + 9, y + 33);
        c.lineTo(x + 42, y + 48);
        c.stroke();
      }
    } else if (biome === 'CRYSTAL' || biome === 'DARK') {
      c.globalAlpha = 0.18;
      c.strokeStyle = accent;
      c.lineWidth = 1.6;
      for (let i = 0; i < 28; i++) {
        const x = hash(i + 6300) * ARENA_W, y = hash(i + 6400) * ARENA_H, ch = 8 + hash(i + 6500) * 23;
        c.beginPath();
        c.moveTo(x - ch * 0.35, y);
        c.lineTo(x, y - ch);
        c.lineTo(x + ch * 0.35, y);
        c.lineTo(x, y + ch * 0.6);
        c.closePath();
        c.stroke();
      }
    }
    c.globalAlpha = 1;

    for (let i = 0; i < 12; i++) {
      const x = hash(i + 4100) * ARENA_W, y = hash(i + 4200) * ARENA_H;
      c.save();
      c.translate(x, y);
      c.rotate(hash(i + 4300) * Math.PI);
      c.globalAlpha = 0.24;
      c.fillStyle = '#050b13';
      c.fillRect(-12, -4, 24, 8);
      c.fillRect(-4, -9, 8, 18);
      c.strokeStyle = '#82909c';
      c.lineWidth = 1;
      c.strokeRect(-12, -4, 24, 8);
      c.restore();
    }
    c.globalAlpha = 1;

    // Bake static decorations into cached arena layer
    for (const d of (battle.decorations || [])) {
      c.save();
      c.translate(d.x, d.y);
      c.rotate(d.angle || 0);
      c.scale(d.scale || 1, d.scale || 1);
      c.globalAlpha = 0.78;
      if (d.kind === 'ALIEN_FLORA') {
        c.strokeStyle = d.variant % 2 ? '#75b96d' : '#43a98b';
        c.lineWidth = 4;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(0, 12);
        c.lineTo(0, -15);
        c.moveTo(0, -3);
        c.lineTo(-12, -14);
        c.moveTo(0, 2);
        c.lineTo(13, -10);
        c.stroke();
        c.fillStyle = '#9bd18b';
        c.beginPath();
        c.ellipse(-12, -14, 8, 4, -0.5, 0, Math.PI * 2);
        c.ellipse(13, -10, 8, 4, 0.5, 0, Math.PI * 2);
        c.fill();
      } else if (d.kind === 'ICE_SPIRE' || d.kind === 'CRYSTAL' || d.kind === 'OBSIDIAN') {
        c.fillStyle = d.kind === 'ICE_SPIRE' ? 'rgba(174,229,245,.55)' : d.kind === 'CRYSTAL' ? 'rgba(173,126,229,.52)' : 'rgba(112,119,178,.48)';
        c.strokeStyle = d.kind === 'ICE_SPIRE' ? '#d8f5ff' : accent;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(-9, 12);
        c.lineTo(-4, -12);
        c.lineTo(1, -25);
        c.lineTo(8, -7);
        c.lineTo(12, 12);
        c.closePath();
        c.fill();
        c.stroke();
      } else if (d.kind === 'LAVA_VENT') {
        c.fillStyle = '#281b1b';
        c.strokeStyle = '#a94c2e';
        c.lineWidth = 2;
        c.beginPath();
        c.ellipse(0, 0, 17, 9, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.strokeStyle = '#ff7438';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(-8, 0);
        c.lineTo(-2, -5);
        c.lineTo(3, 1);
        c.lineTo(9, -3);
        c.stroke();
      } else if (d.kind === 'INDUSTRIAL_WRECK' || d.kind === 'RUIN' || d.kind === 'SCRAP') {
        c.fillStyle = '#202a34';
        c.strokeStyle = accent;
        c.lineWidth = 1.2;
        c.fillRect(-16, -7, 30, 14);
        c.fillRect(-7, -15, 13, 30);
        c.strokeRect(-16, -7, 30, 14);
        c.strokeStyle = '#d17a55';
        c.beginPath();
        c.moveTo(-12, -5);
        c.lineTo(10, 5);
        c.stroke();
      } else {
        c.fillStyle = '#927044';
        c.strokeStyle = '#d0a66a';
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(-14, 8);
        c.lineTo(-9, -8);
        c.lineTo(2, -14);
        c.lineTo(15, -3);
        c.lineTo(10, 10);
        c.closePath();
        c.fill();
        c.stroke();
      }
      c.restore();
    }
  }
  c.restore();
}

function getBattleBgCache(battle) {
  const key = `${battle.kind}|${battle.layoutSeed || 0}|${battle.theme?.biome || ''}|${(battle.decorations || []).length}`;
  if (battleBgCache.key === key && battleBgCache.canvas) return battleBgCache;
  // Cap offscreen arena resolution at 0.5x on high-res arenas for low Android WebView VRAM overhead
  const scale = ARENA_W > 1800 ? 0.5 : 1;
  const off = createOffscreenCanvas(ARENA_W * scale, ARENA_H * scale);
  if (!off) return null;
  off.ctx.scale(scale, scale);
  paintStaticBattlefieldBase(off.ctx, battle);
  battleBgCache.key = key;
  battleBgCache.canvas = off.canvas;
  battleBgCache.scale = scale;
  return battleBgCache;
}

export function drawBattlefieldAtmosphere(c, battle) {
  const cached = getBattleBgCache(battle);
  if (cached && cached.canvas) {
    c.drawImage(cached.canvas, 0, 0, ARENA_W, ARENA_H);
  } else {
    paintStaticBattlefieldBase(c, battle);
  }

  // Only draw animated hazard rings per frame (zero procedural noise regeneration)
  if (battle.kind !== 'NAVAL' && battle.decorations && battle.decorations.length) {
    for (const d of battle.decorations) {
      if (!d.hazardous) continue;
      const pulse = 0.5 + 0.5 * Math.sin((battle.elapsed || state.animTime) * 3.2 + d.x * 0.013);
      const col = d.kind === 'LAVA_VENT' ? '#ff6538' : d.kind === 'CRYSTAL' ? '#d69aff' : '#ffb36b';
      c.save();
      c.globalAlpha = 0.14 + pulse * 0.14;
      c.strokeStyle = col;
      c.lineWidth = 2;
      c.beginPath();
      c.arc(d.x, d.y, d.hazardRadius * (0.88 + pulse * 0.12), 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 0.045 + pulse * 0.035;
      c.fillStyle = col;
      c.beginPath();
      c.arc(d.x, d.y, d.hazardRadius, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }
}

// ============================================================================
// CAPPED RENDER-SIDE COMBAT JUICE (TRACERS, HIT-FLASH, SHOCKWAVES, TICKS)
// ============================================================================
function pushCapped(arr, item, maxLen) {
  if (arr.length >= maxLen) arr.shift();
  arr.push(item);
}

function updateCombatVfx(combat) {
  const now = state.animTime || 0;
  if (combatVfx.ref !== combat) {
    combatVfx.ref = combat;
    combatVfx.lastTime = now;
    combatVfx.lastFloatCount = (combat.floatTexts || []).length;
    combatVfx.unitSnap.clear();
    combatVfx.objSnap.clear();
    combatVfx.tracers.length = 0;
    combatVfx.shockwaves.length = 0;
    combatVfx.ticks.length = 0;
    for (const u of combat.units) {
      combatVfx.unitSnap.set(u.id, {
        hp: u.hp,
        shields: u.shields || 0,
        muzzle: u.muzzleFlash || 0,
        hitFlash: 0,
        hitShield: false
      });
    }
    for (const obj of combat.objectives) {
      combatVfx.objSnap.set(obj.name, {
        owner: obj.owner,
        bucket: Math.trunc((obj.prog || 0) / 25)
      });
    }
    return;
  }

  const dt = clamp(now - combatVfx.lastTime, 0, 0.05);
  combatVfx.lastTime = now;
  const simFloatCount = (combat.floatTexts || []).length;
  const simAddedFloat = simFloatCount > combatVfx.lastFloatCount;
  combatVfx.lastFloatCount = simFloatCount;

  // Step existing capped VFX arrays
  for (let i = combatVfx.tracers.length - 1; i >= 0; i--) {
    combatVfx.tracers[i].life -= dt;
    if (combatVfx.tracers[i].life <= 0) combatVfx.tracers.splice(i, 1);
  }
  for (let i = combatVfx.shockwaves.length - 1; i >= 0; i--) {
    const sw = combatVfx.shockwaves[i];
    sw.life -= dt;
    sw.r += sw.grow * dt;
    if (sw.life <= 0) combatVfx.shockwaves.splice(i, 1);
  }
  for (let i = combatVfx.ticks.length - 1; i >= 0; i--) {
    const tk = combatVfx.ticks[i];
    tk.life -= dt;
    tk.y -= 24 * dt;
    if (tk.life <= 0) combatVfx.ticks.splice(i, 1);
  }

  // Diff units for muzzle tracers, hit-flash frames, damage ticks, and destruction shockwaves
  for (const u of combat.units) {
    let snap = combatVfx.unitSnap.get(u.id);
    if (!snap) {
      snap = { hp: u.hp, shields: u.shields || 0, muzzle: u.muzzleFlash || 0, hitFlash: 0, hitShield: false };
      combatVfx.unitSnap.set(u.id, snap);
    }
    snap.hitFlash = Math.max(0, snap.hitFlash - dt);

    // Muzzle flash spike -> short-lived directional beam/tracer ray
    const mNow = u.muzzleFlash || 0;
    if (mNow > snap.muzzle + 0.025 && u.hp > 0 && !u.fled) {
      const len = combat.kind === 'NAVAL' ? Math.min(u.range * 0.48, 175) : Math.min(u.range * 0.44, 130);
      const sx = u.x + Math.cos(u.aim) * (u.radius * 0.9);
      const sy = u.y + Math.sin(u.aim) * (u.radius * 0.9);
      pushCapped(combatVfx.tracers, {
        x1: sx,
        y1: sy,
        x2: sx + Math.cos(u.aim) * len,
        y2: sy + Math.sin(u.aim) * len,
        color: u.side === 'P' ? '#7dd3fc' : '#fda4af',
        life: 0.11,
        maxLife: 0.11
      }, MAX_RENDER_TRACERS);
    }
    snap.muzzle = mNow;

    // Damage diff -> crisp hit-flash + floating damage tick (only if simulation didn't already emit one)
    const shdNow = u.shields || 0;
    const shdLoss = Math.max(0, snap.shields - shdNow);
    const hpLoss = Math.max(0, snap.hp - u.hp);
    const totalLoss = shdLoss + hpLoss;
    if (totalLoss >= 1) {
      snap.hitFlash = 0.13;
      snap.hitShield = shdLoss > hpLoss;
      if (!simAddedFloat) {
        const idHash = String(u.id || '').charCodeAt(0) || 0;
        pushCapped(combatVfx.ticks, {
          x: u.x + ((idHash % 7) - 3) * 2.5,
          y: u.y - u.radius - 10,
          text: `-${Math.round(totalLoss)}`,
          color: snap.hitShield ? '#7dd3fc' : (u.side === 'P' ? '#fda4af' : '#fde68a'),
          size: totalLoss >= 18 ? 13 : 11,
          life: 0.68,
          maxLife: 0.68
        }, MAX_RENDER_TICKS);
      }
    }

    // Unit destroyed -> crisp radial shockwave
    if (snap.hp > 0 && u.hp <= 0) {
      pushCapped(combatVfx.shockwaves, {
        x: u.x,
        y: u.y,
        r: u.radius * 0.6,
        grow: 150,
        color: u.side === 'P' ? '#38bdf8' : '#fb7185',
        life: 0.42,
        maxLife: 0.42
      }, MAX_RENDER_SHOCKWAVES);
    }

    snap.hp = u.hp;
    snap.shields = shdNow;
  }

  // Diff objectives for capture milestone ticks & ownership flip shockwaves
  for (const obj of combat.objectives) {
    let os = combatVfx.objSnap.get(obj.name);
    const curBucket = Math.trunc((obj.prog || 0) / 25);
    if (!os) {
      os = { owner: obj.owner, bucket: curBucket };
      combatVfx.objSnap.set(obj.name, os);
    }
    if (obj.owner !== os.owner) {
      const col = obj.owner === 'P' ? '#38bdf8' : obj.owner === 'E' ? '#fb7185' : '#fbbf24';
      pushCapped(combatVfx.shockwaves, {
        x: obj.x,
        y: obj.y,
        r: obj.r * 0.45,
        grow: 165,
        color: col,
        life: 0.55,
        maxLife: 0.55
      }, MAX_RENDER_SHOCKWAVES);
      pushCapped(combatVfx.ticks, {
        x: obj.x,
        y: obj.y - obj.r - 18,
        text: obj.owner === 'P' ? 'CAPTURED' : obj.owner === 'E' ? 'LOST' : 'CONTESTED',
        color: col,
        size: 12,
        life: 1.0,
        maxLife: 1.0
      }, MAX_RENDER_TICKS);
      os.owner = obj.owner;
      os.bucket = curBucket;
    } else if (curBucket !== os.bucket) {
      if (curBucket !== 0) {
        const pct = Math.min(100, Math.abs(curBucket) * 25);
        pushCapped(combatVfx.ticks, {
          x: obj.x,
          y: obj.y - obj.r - 12,
          text: `${curBucket > 0 ? '+' : '-'}${pct}% CAP`,
          color: curBucket > 0 ? '#7dd3fc' : '#fda4af',
          size: 10,
          life: 0.72,
          maxLife: 0.72
        }, MAX_RENDER_TICKS);
      }
      os.bucket = curBucket;
    }
  }
}

export function drawCombat(longPressState = null) {
  const combat = state.combat;
  if (!combat) return;
  const cCanvas = document.getElementById('combatCanvas');
  if (!cCanvas) return;
  if (cCanvas.width === 0 || cCanvas.height === 0) resizeCombatCanvas();
  const cCtx = cCanvas.getContext('2d');
  cCtx.setTransform(1, 0, 0, 1, 0, 0);

  updateCombatVfx(combat);

  const cam = combatCamTransform();
  const { w, h, zoom, cx, cy } = cam;

  cCtx.fillStyle = combat.kind === 'NAVAL' ? '#02050e' : '#080e1a';
  cCtx.fillRect(0, 0, w, h);

  // Subtle parallax star drift behind naval combat arena (cached STARS, zero noise regen)
  if (combat.kind === 'NAVAL') {
    cCtx.save();
    for (let i = 0; i < TWINKLE_STARS.length; i++) {
      const s = TWINKLE_STARS[i];
      const sx = ((s.x * w - cx * 0.08) % w + w) % w;
      const sy = ((s.y * h - cy * 0.08) % h + h) % h;
      cCtx.globalAlpha = 0.22 + 0.36 * (0.5 + 0.5 * Math.sin(state.animTime * s.speed + s.phase));
      cCtx.fillStyle = s.color;
      cCtx.fillRect(sx, sy, s.r, s.r);
    }
    cCtx.restore();
  }

  cCtx.save();
  cCtx.translate(w / 2, h / 2);
  cCtx.scale(zoom, zoom);
  cCtx.translate(-cx, -cy);

  drawBattlefieldAtmosphere(cCtx, combat);
  cCtx.strokeStyle = combat.kind === 'GROUND' ? (combat.theme?.stroke || 'rgba(56, 189, 248, 0.45)') : 'rgba(56, 189, 248, 0.45)';
  cCtx.lineWidth = 3;
  cCtx.strokeRect(0, 0, ARENA_W, ARENA_H);

  // Objectives with subtle pulse ring when contested/capturing
  for (const obj of combat.objectives) {
    const col = obj.owner === 'P' ? '#38bdf8' : obj.owner === 'E' ? '#fb7185' : '#fbbf24';
    const pct = Math.abs(obj.prog) / 100;
    const isContested = obj.owner === 'N' || (pct > 0.02 && pct < 0.99);
    cCtx.save();
    cCtx.beginPath();
    cCtx.arc(obj.x, obj.y, obj.r, 0, Math.PI * 2);
    cCtx.fillStyle = obj.owner === 'P' ? 'rgba(56,189,248,0.13)' : obj.owner === 'E' ? 'rgba(251,113,133,0.13)' : 'rgba(251,191,36,0.11)';
    cCtx.fill();
    if (isContested) {
      const pulse = 0.5 + 0.5 * Math.sin(state.animTime * 4.2 + obj.x * 0.01);
      cCtx.beginPath();
      cCtx.arc(obj.x, obj.y, obj.r + 5 + pulse * 5, 0, Math.PI * 2);
      cCtx.strokeStyle = col;
      cCtx.globalAlpha = 0.32 - pulse * 0.16;
      cCtx.lineWidth = 1.6;
      cCtx.stroke();
      cCtx.globalAlpha = 1;
    }
    cCtx.strokeStyle = col;
    cCtx.lineWidth = 2;
    cCtx.setLineDash([8, 6]);
    cCtx.stroke();
    cCtx.setLineDash([]);
    if (pct > 0.02) {
      cCtx.beginPath();
      cCtx.arc(obj.x, obj.y, obj.r - 6, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
      cCtx.strokeStyle = obj.prog > 0 ? '#38bdf8' : '#fb7185';
      cCtx.lineWidth = 4;
      cCtx.stroke();
    }
    cCtx.fillStyle = col;
    cCtx.font = 'bold 11px ui-monospace, monospace';
    cCtx.textAlign = 'center';
    cCtx.fillText(obj.name.toUpperCase(), obj.x, obj.y - obj.r - 8);
    cCtx.restore();
  }

  for (const o of combat.obstacles) {
    cCtx.save();
    cCtx.translate(o.x, o.y);
    if (o.kind === 'ASTEROID' && o.verts) {
      cCtx.beginPath();
      cCtx.moveTo(o.verts[0].x, o.verts[0].y);
      for (let i = 1; i < o.verts.length; i++) cCtx.lineTo(o.verts[i].x, o.verts[i].y);
      cCtx.closePath();
      const asteroidHp = Math.max(0, o.hp / o.maxHp);
      cCtx.fillStyle = asteroidHp > 0.66 ? '#334155' : asteroidHp > 0.33 ? '#273449' : '#1b2638';
      cCtx.fill();
      cCtx.strokeStyle = asteroidHp > 0.5 ? '#64748b' : '#94a3b8';
      cCtx.lineWidth = 2;
      cCtx.stroke();
      if (asteroidHp < 0.82) {
        cCtx.save();
        cCtx.strokeStyle = `rgba(226,232,240,${0.18 + (1 - asteroidHp) * 0.62})`;
        cCtx.lineWidth = 1.5;
        const crackCount = asteroidHp < 0.38 ? 4 : 2;
        for (let ci = 0; ci < crackCount; ci++) {
          const a = (ci * 2.399 + (o.seed || 0)) % (Math.PI * 2);
          cCtx.beginPath();
          cCtx.moveTo(Math.cos(a) * o.r * 0.12, Math.sin(a) * o.r * 0.12);
          cCtx.lineTo(Math.cos(a + 0.22) * o.r * 0.48, Math.sin(a + 0.22) * o.r * 0.48);
          cCtx.lineTo(Math.cos(a - 0.08) * o.r * 0.86, Math.sin(a - 0.08) * o.r * 0.86);
          cCtx.stroke();
        }
        cCtx.restore();
      }
    } else if (o.kind === 'BARRICADE') {
      cCtx.save();
      cCtx.rotate(o.angle || 0);
      if (o.ttl != null) {
        const pulse = 0.55 + 0.35 * Math.sin(state.animTime * 8);
        // Layered energy field rim (no per-frame blur filters)
        cCtx.fillStyle = `rgba(56, 189, 248, ${(0.12 + pulse * 0.08).toFixed(2)})`;
        cCtx.fillRect(-o.r - 4, -o.r * 0.65 - 4, (o.r + 4) * 2, (o.r * 0.65 + 4) * 2);
        cCtx.fillStyle = `rgba(56, 189, 248, ${(0.22 + pulse * 0.14).toFixed(2)})`;
        cCtx.strokeStyle = '#7dd3fc';
        cCtx.lineWidth = 2.2;
        cCtx.fillRect(-o.r, -o.r * 0.65, o.r * 2, o.r * 1.3);
        cCtx.strokeRect(-o.r, -o.r * 0.65, o.r * 2, o.r * 1.3);
      } else {
        cCtx.fillStyle = 'rgba(251, 191, 36, 0.25)';
        cCtx.strokeStyle = '#fbbf24';
        cCtx.lineWidth = 2.5;
        cCtx.fillRect(-o.r, -o.r * 0.65, o.r * 2, o.r * 1.3);
        cCtx.strokeRect(-o.r, -o.r * 0.65, o.r * 2, o.r * 1.3);
        cCtx.strokeStyle = 'rgba(255,230,160,0.55)';
        cCtx.lineWidth = 1;
        cCtx.beginPath();
        cCtx.moveTo(-o.r * 0.65, -o.r * 0.35);
        cCtx.lineTo(o.r * 0.65, o.r * 0.35);
        cCtx.stroke();
      }
      cCtx.restore();
      if (o.ttl != null) {
        const pct = clamp(o.ttl / 10.0, 0, 1);
        cCtx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        cCtx.fillRect(-16, o.r + 4, 32, 3.5);
        cCtx.fillStyle = '#38bdf8';
        cCtx.fillRect(-16, o.r + 4, 32 * pct, 3.5);
      }
    } else if (o.kind === 'RIDGE' && o.verts) {
      cCtx.beginPath();
      cCtx.moveTo(o.verts[0].x, o.verts[0].y);
      for (let vi = 1; vi < o.verts.length; vi++) cCtx.lineTo(o.verts[vi].x, o.verts[vi].y);
      cCtx.closePath();
      const ridgePalette = {
        DESERT: ['#665039', '#b08b58'], JUNGLE: ['#234b3c', '#63936c'], ICE: ['#456b80', '#b6dce9'],
        INDUSTRIAL: ['#454044', '#a06f60'], CRYSTAL: ['#3d3151', '#9e82c5'], DARK: ['#2c3450', '#7884b6'],
        VOLCANIC: ['#49271f', '#c36a3c'], URBAN: ['#3d3944', '#9b858d'], BARREN: ['#3c4852', '#8795a1']
      };
      const ridgeColors = ridgePalette[combat.theme?.biome || 'BARREN'] || ridgePalette.BARREN;
      cCtx.fillStyle = ridgeColors[0];
      cCtx.fill();
      cCtx.strokeStyle = ridgeColors[1];
      cCtx.lineWidth = 2;
      cCtx.stroke();
      cCtx.strokeStyle = ridgeColors[1] + '88';
      cCtx.lineWidth = 1;
      cCtx.beginPath();
      cCtx.moveTo(-o.r * 0.45, o.r * 0.12);
      cCtx.lineTo(o.r * 0.18, -o.r * 0.3);
      cCtx.stroke();
    } else {
      cCtx.beginPath();
      cCtx.arc(0, 0, o.r, 0, Math.PI * 2);
      cCtx.fillStyle = '#1e293b';
      cCtx.fill();
      cCtx.strokeStyle = '#334155';
      cCtx.lineWidth = 2;
      cCtx.stroke();
    }
    cCtx.restore();
  }

  // Short-lived beam / tracer lines (capped)
  if (combatVfx.tracers.length) {
    cCtx.save();
    cCtx.lineCap = 'round';
    for (const tr of combatVfx.tracers) {
      const t = clamp(tr.life / tr.maxLife, 0, 1);
      cCtx.globalAlpha = t * 0.34;
      cCtx.strokeStyle = tr.color;
      cCtx.lineWidth = 4.2;
      cCtx.beginPath();
      cCtx.moveTo(tr.x1, tr.y1);
      cCtx.lineTo(tr.x2, tr.y2);
      cCtx.stroke();

      cCtx.globalAlpha = t * 0.82;
      cCtx.strokeStyle = '#ffffff';
      cCtx.lineWidth = 1.3;
      cCtx.beginPath();
      cCtx.moveTo(tr.x1, tr.y1);
      cCtx.lineTo(tr.x2, tr.y2);
      cCtx.stroke();
    }
    cCtx.restore();
  }

  // Projectiles with crisp tracer tails & layered core glow (no per-frame blur filters)
  for (const p of combat.projectiles) {
    cCtx.save();
    if (p.trail && p.trail.length > 1) {
      cCtx.lineCap = 'round';
      cCtx.strokeStyle = p.color;
      cCtx.globalAlpha = 0.28;
      cCtx.lineWidth = p.splash ? 7.5 : 3.6;
      cCtx.beginPath();
      cCtx.moveTo(p.trail[0].x, p.trail[0].y);
      for (let ti = 1; ti < p.trail.length; ti++) cCtx.lineTo(p.trail[ti].x, p.trail[ti].y);
      cCtx.lineTo(p.x, p.y);
      cCtx.stroke();

      cCtx.strokeStyle = '#ffffff';
      cCtx.globalAlpha = 0.45;
      cCtx.lineWidth = p.splash ? 2.2 : 1.1;
      cCtx.beginPath();
      cCtx.moveTo(p.trail[p.trail.length - 1].x, p.trail[p.trail.length - 1].y);
      cCtx.lineTo(p.x, p.y);
      cCtx.stroke();
    }
    cCtx.globalAlpha = 1;
    cCtx.translate(p.x, p.y);
    cCtx.rotate(Math.atan2(p.vy, p.vx));
    if (p.weapon === 'cannon' || p.splash > 0) {
      cCtx.fillStyle = p.color;
      cCtx.globalAlpha = 0.28;
      cCtx.beginPath();
      cCtx.ellipse(0, 0, 14, 7.5, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.globalAlpha = 1;
      cCtx.beginPath();
      cCtx.moveTo(9, 0);
      cCtx.lineTo(-5, -4);
      cCtx.lineTo(-12, 0);
      cCtx.lineTo(-5, 4);
      cCtx.closePath();
      cCtx.fill();
      cCtx.fillStyle = '#fff7d6';
      cCtx.fillRect(-3, -1.2, 9, 2.4);
    } else if (p.weapon === 'plasma') {
      cCtx.fillStyle = p.color;
      cCtx.globalAlpha = 0.28;
      cCtx.beginPath();
      cCtx.ellipse(1, 0, 13, 7.5, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.globalAlpha = 1;
      cCtx.beginPath();
      cCtx.ellipse(1, 0, 9, 4.5, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.fillStyle = '#fff';
      cCtx.beginPath();
      cCtx.arc(3, 0, 2.2, 0, Math.PI * 2);
      cCtx.fill();
    } else {
      cCtx.strokeStyle = p.color;
      cCtx.globalAlpha = 0.3;
      cCtx.lineWidth = 6.5;
      cCtx.beginPath();
      cCtx.moveTo(-18, 0);
      cCtx.lineTo(9, 0);
      cCtx.stroke();
      cCtx.globalAlpha = 1;
      cCtx.lineWidth = 3.0;
      cCtx.beginPath();
      cCtx.moveTo(-17, 0);
      cCtx.lineTo(8, 0);
      cCtx.stroke();
      cCtx.strokeStyle = 'rgba(255,255,255,.94)';
      cCtx.lineWidth = 1.2;
      cCtx.beginPath();
      cCtx.moveTo(-8, 0);
      cCtx.lineTo(7, 0);
      cCtx.stroke();
    }
    cCtx.restore();
  }

  // Radial shockwaves (simulation + render-side, strictly capped, no per-frame blur filters)
  const simShockwaves = combat.shockwaves || [];
  const swStart = Math.max(0, simShockwaves.length - MAX_RENDER_SHOCKWAVES);
  for (let i = swStart; i < simShockwaves.length; i++) {
    const sw = simShockwaves[i];
    const t = clamp(sw.life / sw.maxLife, 0, 1);
    cCtx.save();
    cCtx.strokeStyle = sw.color;
    cCtx.globalAlpha = t * 0.26;
    cCtx.lineWidth = 7;
    cCtx.beginPath();
    cCtx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.globalAlpha = t * 0.78;
    cCtx.lineWidth = 2.4;
    cCtx.beginPath();
    cCtx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
    cCtx.stroke();
    if (sw.r > 12) {
      cCtx.globalAlpha = t * 0.42;
      cCtx.lineWidth = 1.2;
      cCtx.beginPath();
      cCtx.arc(sw.x, sw.y, sw.r * 0.68, 0, Math.PI * 2);
      cCtx.stroke();
    }
    cCtx.restore();
  }
  for (const sw of combatVfx.shockwaves) {
    const t = clamp(sw.life / sw.maxLife, 0, 1);
    cCtx.save();
    cCtx.strokeStyle = sw.color;
    cCtx.globalAlpha = t * 0.24;
    cCtx.lineWidth = 6;
    cCtx.beginPath();
    cCtx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.globalAlpha = t * 0.8;
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
    cCtx.stroke();
    cCtx.restore();
  }

  for (const wr of (combat.wrecks || [])) {
    cCtx.save();
    cCtx.translate(wr.x, wr.y);
    cCtx.rotate(wr.angle);
    cCtx.globalAlpha = clamp(wr.life / wr.maxLife, 0, 0.78);
    cCtx.fillStyle = '#111827';
    cCtx.strokeStyle = wr.side === 'P' ? '#64748b' : '#9f5360';
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.moveTo(-wr.r * 1.3, -wr.r * 0.45);
    cCtx.lineTo(wr.r * 0.65, -wr.r * 0.58);
    cCtx.lineTo(wr.r * 1.15, 0);
    cCtx.lineTo(wr.r * 0.45, wr.r * 0.5);
    cCtx.lineTo(-wr.r * 1.1, wr.r * 0.35);
    cCtx.closePath();
    cCtx.fill();
    cCtx.stroke();
    cCtx.strokeStyle = '#f97316';
    cCtx.globalAlpha *= 0.72;
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.moveTo(-wr.r * 0.4, -wr.r * 0.12);
    cCtx.lineTo(wr.r * 0.55, wr.r * 0.18);
    cCtx.stroke();
    cCtx.restore();
  }

  if (combat.strikes && combat.strikes.length) {
    for (const st of combat.strikes) {
      const pct = clamp(1 - st.timer / Math.max(0.01, st.maxTimer), 0, 1);
      const col = st.side === 'P' ? '#38bdf8' : '#fb7185';
      cCtx.save();
      cCtx.strokeStyle = col;
      cCtx.lineWidth = 2;
      cCtx.setLineDash([6, 4]);
      cCtx.beginPath();
      cCtx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      cCtx.stroke();
      cCtx.setLineDash([]);
      cCtx.fillStyle = st.side === 'P' ? 'rgba(56,189,248,0.14)' : 'rgba(251,113,133,0.16)';
      cCtx.beginPath();
      cCtx.arc(st.x, st.y, st.r * pct, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();
    }
  }

  if (combat.orders) {
    for (const u of combat.units) {
      if (u.hp <= 0 || u.fled || u.side !== 'P' || u.id === combat.activeId) continue;
      const ord = combat.orders[u.id];
      if (!ord) continue;
      const dOrd = Math.hypot(ord.targetX - u.x, ord.targetY - u.y);
      if (dOrd > 40) {
        cCtx.save();
        cCtx.strokeStyle = ord.type === 'ADVANCE' ? 'rgba(251,113,133,0.48)' : 'rgba(56,189,248,0.48)';
        cCtx.lineWidth = 1.6;
        cCtx.setLineDash([5, 5]);
        cCtx.beginPath();
        cCtx.moveTo(u.x, u.y);
        cCtx.lineTo(ord.targetX, ord.targetY);
        cCtx.stroke();
        cCtx.setLineDash([]);
        const a = Math.atan2(ord.targetY - u.y, ord.targetX - u.x);
        cCtx.translate(ord.targetX, ord.targetY);
        cCtx.rotate(a);
        cCtx.fillStyle = ord.type === 'ADVANCE' ? '#fb7185' : '#38bdf8';
        cCtx.beginPath();
        cCtx.moveTo(6, 0);
        cCtx.lineTo(-5, -4);
        cCtx.lineTo(-5, 4);
        cCtx.closePath();
        cCtx.fill();
        cCtx.restore();
      }
    }
  }

  for (const u of combat.units) {
    if (u.hp <= 0 || u.fled) continue;
    const isActive = u.id === combat.activeId;
    const snap = combatVfx.unitSnap.get(u.id);
    cCtx.save();
    const movingBob = combat.kind === 'GROUND' && Math.hypot(u.vx || 0, u.vy || 0) > 12 ? Math.sin(state.animTime * 15 + u.x * 0.03) * 1.35 : 0;
    cCtx.translate(u.x, u.y + movingBob);
    const enginePulse = 0.72 + Math.sin(state.animTime * 13 + u.x * 0.01) * 0.22;
    if (combat.kind === 'NAVAL') {
      cCtx.save();
      cCtx.rotate(u.aim);
      cCtx.fillStyle = u.side === 'P' ? '#38bdf8' : '#fb7185';
      cCtx.globalAlpha = 0.14 * enginePulse;
      cCtx.beginPath();
      cCtx.ellipse(-u.radius * 0.96, 0, u.radius * 1.12, u.radius * 0.36, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.globalAlpha = 0.28 * enginePulse;
      cCtx.beginPath();
      cCtx.ellipse(-u.radius * 0.92, 0, u.radius * 0.85, u.radius * 0.22, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();
    }
    if (u.routing) {
      cCtx.beginPath();
      cCtx.arc(0, 0, u.radius + 7 + Math.sin(state.animTime * 10) * 2, 0, Math.PI * 2);
      cCtx.strokeStyle = '#fde047';
      cCtx.lineWidth = 2.5;
      cCtx.stroke();
    } else if (isActive) {
      const activePulse = 0.5 + 0.5 * Math.sin(state.animTime * 5);
      cCtx.beginPath();
      cCtx.arc(0, 0, u.radius + 9 + activePulse * 2, 0, Math.PI * 2);
      cCtx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
      cCtx.lineWidth = 1.5;
      cCtx.stroke();
      cCtx.beginPath();
      cCtx.arc(0, 0, u.radius + 8, 0, Math.PI * 2);
      cCtx.strokeStyle = '#fbbf24';
      cCtx.lineWidth = 2;
      cCtx.stroke();
    }
    cCtx.rotate(u.aim);
    if (u.recoil > 0) cCtx.translate(-u.recoil * (combat.kind === 'NAVAL' ? 2.2 : 1.5), 0);
    if (combat.kind === 'NAVAL') drawNavalSprite(cCtx, u);
    else drawGroundSprite(cCtx, u);

    // Hit-flash frame overlay (crisp 2-4 frame flash without blur)
    const flashAlpha = snap && snap.hitFlash > 0 ? clamp(snap.hitFlash / 0.13, 0, 1) : 0;
    if (flashAlpha > 0) {
      cCtx.save();
      cCtx.globalAlpha = flashAlpha * 0.52;
      cCtx.fillStyle = snap.hitShield ? '#7dd3fc' : '#ffffff';
      cCtx.beginPath();
      cCtx.arc(0, 0, u.radius * 0.95, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.globalAlpha = flashAlpha * 0.85;
      cCtx.strokeStyle = snap.hitShield ? '#bae6fd' : '#fff7d6';
      cCtx.lineWidth = 2.2;
      cCtx.beginPath();
      cCtx.arc(0, 0, u.radius + 3, 0, Math.PI * 2);
      cCtx.stroke();
      cCtx.restore();
    }

    if (u.muzzleFlash > 0) {
      cCtx.save();
      const mf = clamp(u.muzzleFlash / 0.095, 0, 1);
      cCtx.globalAlpha = mf * 0.35;
      cCtx.fillStyle = u.side === 'P' ? '#38bdf8' : '#fb7185';
      cCtx.beginPath();
      cCtx.ellipse(u.radius * 1.15, 0, u.radius * 0.55, 7, 0, 0, Math.PI * 2);
      cCtx.fill();
      cCtx.globalAlpha = mf;
      cCtx.fillStyle = '#fff7cc';
      cCtx.beginPath();
      cCtx.moveTo(u.radius * 0.8, -4);
      cCtx.lineTo(u.radius * 1.6, 0);
      cCtx.lineTo(u.radius * 0.8, 4);
      cCtx.closePath();
      cCtx.fill();
      cCtx.restore();
    }
    if (u.impactPulse > 0) {
      cCtx.save();
      cCtx.globalAlpha = clamp(u.impactPulse / 0.22, 0, 1) * 0.65;
      cCtx.strokeStyle = '#fff';
      cCtx.lineWidth = 2;
      cCtx.beginPath();
      cCtx.arc(0, 0, u.radius + 5 + (1 - u.impactPulse / 0.22) * 12, 0, Math.PI * 2);
      cCtx.stroke();
      cCtx.restore();
    }
    cCtx.restore();

    const hpPct = clamp(u.hp / u.maxHp, 0, 1);
    cCtx.fillStyle = '#0f172a';
    cCtx.fillRect(u.x - 18, u.y + u.radius + 6, 36, 4);
    cCtx.fillStyle = hpPct > 0.5 ? '#34d399' : hpPct > 0.25 ? '#fbbf24' : '#fb7185';
    cCtx.fillRect(u.x - 18, u.y + u.radius + 6, 36 * hpPct, 4);
    if (u.maxShields > 0 && u.shields > 0) {
      cCtx.fillStyle = '#38bdf8';
      cCtx.fillRect(u.x - 18, u.y + u.radius + 11, 36 * clamp(u.shields / u.maxShields, 0, 1), 2.5);
    }
    if (u.routing) {
      cCtx.fillStyle = '#fde047';
      cCtx.font = 'bold 9px ui-monospace, monospace';
      cCtx.textAlign = 'center';
      cCtx.fillText('ROUT', u.x, u.y - u.radius - 7);
    }
    const vetRank = (combat.kind === 'NAVAL' ? u.ship?.vetRank : u.reg?.vetRank) || 0;
    if (vetRank > 0) {
      cCtx.fillStyle = vetRank >= 2 ? '#fbbf24' : '#38bdf8';
      cCtx.font = 'bold 10px ui-monospace, monospace';
      cCtx.textAlign = 'center';
      cCtx.fillText(vetRank >= 2 ? '★★' : '★', u.x, u.y - u.radius - 6);
    }
  }

  // Strictly capped particle rendering
  const pLen = combat.particles.length;
  const pStart = Math.max(0, pLen - MAX_RENDER_PARTICLES);
  for (let i = pStart; i < pLen; i++) {
    const pt = combat.particles[i];
    cCtx.save();
    cCtx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    cCtx.fillStyle = pt.color;
    if (pt.r > 2.8) {
      cCtx.beginPath();
      cCtx.moveTo(pt.x - pt.vx * 0.025, pt.y - pt.vy * 0.025);
      cCtx.lineTo(pt.x, pt.y);
      cCtx.lineWidth = Math.max(1, pt.r * 0.55);
      cCtx.strokeStyle = pt.color;
      cCtx.stroke();
    }
    cCtx.beginPath();
    cCtx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.restore();
  }

  // Floating damage & capture ticks (simulation + render-side, strictly capped)
  const simFloats = combat.floatTexts || [];
  const ftStart = Math.max(0, simFloats.length - MAX_RENDER_TICKS);
  for (let i = ftStart; i < simFloats.length; i++) {
    const ft = simFloats[i];
    cCtx.save();
    cCtx.globalAlpha = clamp(ft.life / ft.maxLife, 0, 1);
    cCtx.font = `800 ${ft.size || 12}px ui-monospace, monospace`;
    cCtx.textAlign = 'center';
    cCtx.lineWidth = 3;
    cCtx.strokeStyle = 'rgba(2, 6, 23, 0.9)';
    cCtx.strokeText(ft.text, ft.x, ft.y);
    cCtx.fillStyle = ft.color;
    cCtx.fillText(ft.text, ft.x, ft.y);
    cCtx.restore();
  }
  for (const tk of combatVfx.ticks) {
    cCtx.save();
    cCtx.globalAlpha = clamp(tk.life / tk.maxLife, 0, 1);
    cCtx.font = `800 ${tk.size || 11}px ui-monospace, monospace`;
    cCtx.textAlign = 'center';
    cCtx.lineWidth = 3;
    cCtx.strokeStyle = 'rgba(2, 6, 23, 0.92)';
    cCtx.strokeText(tk.text, tk.x, tk.y);
    cCtx.fillStyle = tk.color;
    cCtx.fillText(tk.text, tk.x, tk.y);
    cCtx.restore();
  }

  const halfW = (w / 2) / zoom;
  const halfH = (h / 2) / zoom;
  const offFriendly = combat.units
    .filter(u => u.side === 'P' && u.hp > 0 && !u.fled &&
      (u.x < cx - halfW || u.x > cx + halfW || u.y < cy - halfH || u.y > cy + halfH))
    .sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))
    .slice(0, 6);
  const padW = 18 / zoom;
  const chevSize = clamp(11 * zoom, 8, 14) / zoom;
  for (const u of offFriendly) {
    const ix = clamp(u.x, cx - halfW + padW, cx + halfW - padW);
    const iy = clamp(u.y, cy - halfH + padW, cy + halfH - padW);
    const ang = Math.atan2(u.y - cy, u.x - cx);
    cCtx.save();
    cCtx.translate(ix, iy);
    cCtx.rotate(ang);
    cCtx.fillStyle = '#38bdf8';
    cCtx.strokeStyle = '#030712';
    cCtx.lineWidth = 1.5 / zoom;
    cCtx.beginPath();
    cCtx.moveTo(chevSize, 0);
    cCtx.lineTo(-chevSize * 0.7, -chevSize * 0.65);
    cCtx.lineTo(-chevSize * 0.35, 0);
    cCtx.lineTo(-chevSize * 0.7, chevSize * 0.65);
    cCtx.closePath();
    cCtx.fill();
    cCtx.stroke();
    cCtx.restore();
  }
  cCtx.restore();

  const mmSize = 148, mmX = w - mmSize - 12, mmY = 12;
  cCtx.save();
  cCtx.fillStyle = 'rgba(10, 17, 34, 0.88)';
  cCtx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
  cCtx.lineWidth = 2;
  cCtx.beginPath();
  if (cCtx.roundRect) cCtx.roundRect(mmX, mmY, mmSize, mmSize, 10);
  else cCtx.rect(mmX, mmY, mmSize, mmSize);
  cCtx.fill();
  cCtx.stroke();

  const sx = mmSize / ARENA_W, sy = mmSize / ARENA_H;
  cCtx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  cCtx.lineWidth = 1;
  cCtx.strokeRect(mmX + 2, mmY + 2, mmSize - 4, mmSize - 4);
  cCtx.fillStyle = '#475569';
  for (const o of combat.obstacles) {
    cCtx.beginPath();
    cCtx.arc(mmX + o.x * sx, mmY + o.y * sy, 2, 0, Math.PI * 2);
    cCtx.fill();
  }
  for (const obj of combat.objectives) {
    cCtx.strokeStyle = obj.owner === 'P' ? '#38bdf8' : obj.owner === 'E' ? '#fb7185' : '#fbbf24';
    cCtx.lineWidth = 1.5;
    cCtx.beginPath();
    cCtx.arc(mmX + obj.x * sx, mmY + obj.y * sy, Math.max(3.5, obj.r * sx), 0, Math.PI * 2);
    cCtx.stroke();
  }
  for (const u of combat.units) {
    if (u.hp <= 0 || u.fled) continue;
    cCtx.fillStyle = u.side === 'P' ? '#38bdf8' : '#fb7185';
    cCtx.beginPath();
    cCtx.arc(mmX + u.x * sx, mmY + u.y * sy, u.id === combat.activeId ? 3.2 : 2.3, 0, Math.PI * 2);
    cCtx.fill();
  }
  const vx = cx - halfW, vy = cy - halfH, vw = halfW * 2, vh = halfH * 2;
  cCtx.strokeStyle = '#ffffff';
  cCtx.lineWidth = 1;
  cCtx.strokeRect(mmX + vx * sx, mmY + vy * sy, vw * sx, vh * sy);
  cCtx.restore();

  if (combat.winner) {
    cCtx.fillStyle = 'rgba(2, 6, 23, 0.68)';
    cCtx.fillRect(0, h * 0.36, w, 110);
    cCtx.strokeStyle = combat.winner === 'P' ? '#38bdf8' : '#fb7185';
    cCtx.lineWidth = 2;
    cCtx.strokeRect(0, h * 0.36, w, 110);
    cCtx.fillStyle = combat.winner === 'P' ? '#38bdf8' : '#fb7185';
    cCtx.font = '800 28px system-ui, sans-serif';
    cCtx.textAlign = 'center';
    cCtx.fillText(combat.winner === 'P' ? 'VICTORY' : 'DEFEAT', w / 2, h * 0.36 + 46);
    cCtx.fillStyle = '#e2e8f0';
    cCtx.font = 'bold 13px ui-monospace, monospace';
    cCtx.fillText(combat.endReason, w / 2, h * 0.36 + 78);
  }

  // Keep #cAbilityName, #cAbilityState, and #cAbilityFill updates intact
  const activeUnit = combat.units.find(u => u.id === combat.activeId && u.hp > 0 && !u.fled);
  const cBtn = document.getElementById('cBtnDash');
  if (activeUnit) {
    const aInfo = getUnitActiveInfo(activeUnit);
    if (cBtn) cBtn.textContent = activeUnit.dashCd > 0 ? `${aInfo.name} (${activeUnit.dashCd.toFixed(1)}s)` : aInfo.name;
    const nEl = document.getElementById('cAbilityName');
    const sEl = document.getElementById('cAbilityState');
    const fEl = document.getElementById('cAbilityFill');
    if (nEl && sEl && fEl) {
      const ready = activeUnit.dashCd <= 0;
      const pct = ready ? 100 : Math.round(clamp(1 - activeUnit.dashCd / Math.max(0.1, aInfo.cd), 0, 1) * 100);
      nEl.textContent = `[Q/SHIFT] ${aInfo.name.toUpperCase()}`;
      sEl.textContent = ready ? 'READY' : `${activeUnit.dashCd.toFixed(1)}s`;
      sEl.style.color = ready ? 'var(--emerald)' : 'var(--amber)';
      fEl.style.width = `${pct}%`;
      fEl.style.background = ready ? 'var(--emerald)' : 'var(--amber)';
    }
  }
  if (longPressState) {
    cCtx.save();
    cCtx.strokeStyle = '#38bdf8';
    cCtx.lineWidth = 3;
    cCtx.beginPath();
    cCtx.arc(longPressState.sx, longPressState.sy, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * longPressState.progress);
    cCtx.stroke();
    cCtx.restore();
  }
}

// ============================================================================
// MAP RENDERING (HiDPI, CACHED NEBULA/STARFIELD PARALLAX, GALAXY & PLANET)
// ============================================================================
function ensureMapBgCache(w, h, dpr) {
  const pad = mapBgCache.pad;
  const key = `${Math.round(w)}|${Math.round(h)}|${dpr}`;
  if (mapBgCache.key === key && mapBgCache.canvas) return mapBgCache.canvas;

  const fullW = w + pad * 2;
  const fullH = h + pad * 2;
  const off = createOffscreenCanvas(fullW * dpr, fullH * dpr);
  if (!off) return null;

  const ctx = off.ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Base deep-space backdrop
  const bgGrad = ctx.createRadialGradient(fullW * 0.32, fullH * 0.25, 20, fullW * 0.5, fullH * 0.5, Math.max(fullW, fullH) * 0.82);
  bgGrad.addColorStop(0, '#0a1630');
  bgGrad.addColorStop(0.55, '#040a1a');
  bgGrad.addColorStop(1, '#02050e');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, fullW, fullH);

  // Pre-rendered nebula clouds (zero per-frame gradient allocations)
  const nebulae = [
    [fullW * 0.22, fullH * 0.34, Math.max(fullW, fullH) * 0.34, 'rgba(30, 94, 168, 0.16)'],
    [fullW * 0.76, fullH * 0.42, Math.max(fullW, fullH) * 0.32, 'rgba(136, 36, 86, 0.13)'],
    [fullW * 0.52, fullH * 0.74, Math.max(fullW, fullH) * 0.28, 'rgba(18, 118, 140, 0.11)'],
    [fullW * 0.50, fullH * 0.22, Math.max(fullW, fullH) * 0.24, 'rgba(245, 158, 11, 0.06)']
  ];
  for (const [nx, ny, nr, col] of nebulae) {
    const ng = ctx.createRadialGradient(nx, ny, 8, nx, ny, nr);
    ng.addColorStop(0, col);
    ng.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ng;
    ctx.fillRect(nx - nr, ny - nr, nr * 2, nr * 2);
  }

  // Subtle tactical coordinate grid (baked once)
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = 48;
  for (let x = step; x < fullW; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, fullH);
  }
  for (let y = step; y < fullH; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(fullW, y);
  }
  ctx.stroke();

  // Cached deterministic starfield
  for (const s of STARS) {
    ctx.fillStyle = s.tint > 0.84 ? `rgba(186, 230, 253, ${s.a.toFixed(2)})`
      : s.tint < 0.1 ? `rgba(253, 230, 138, ${(s.a * 0.9).toFixed(2)})`
      : `rgba(226, 232, 240, ${s.a.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(s.x * fullW, s.y * fullH, s.r, 0, Math.PI * 2);
    ctx.fill();
  }

  mapBgCache.key = key;
  mapBgCache.canvas = off.canvas;
  return off.canvas;
}

export function resizeMap() {
  if (typeof document === 'undefined') return;
  const wrap = document.getElementById('mapWrap');
  const mapCanvas = document.getElementById('map');
  if (!wrap || !mapCanvas) return;
  const cssW = Math.max(1, wrap.clientWidth || mapCanvas.clientWidth || 800);
  const cssH = Math.max(1, wrap.clientHeight || mapCanvas.clientHeight || 600);
  const dpr = getCanvasDpr();
  mapCanvasState.cssW = cssW;
  mapCanvasState.cssH = cssH;
  mapCanvasState.dpr = dpr;
  mapCanvas.width = Math.round(cssW * dpr);
  mapCanvas.height = Math.round(cssH * dpr);
  renderMap();
}

export function drawStarfield(mapCtx, w, h) {
  const dpr = mapCanvasState.dpr || 1;
  const pad = mapBgCache.pad;
  const bg = ensureMapBgCache(w, h, dpr);

  // Gentle parallax drift + subtle focus shift toward selected system
  let targetX = Math.sin(state.animTime * 0.14) * 10;
  let targetY = Math.cos(state.animTime * 0.11) * 7;
  if (state.G && state.view === 'GALAXY') {
    const selSys = state.G.systems.find(s => s.id === state.G.selectedSystemId);
    if (selSys) {
      targetX += (50 - selSys.x) * 0.14;
      targetY += (50 - selSys.y) * 0.12;
    }
  }
  mapCanvasState.parX += (clamp(targetX, -pad + 2, pad - 2) - mapCanvasState.parX) * 0.06;
  mapCanvasState.parY += (clamp(targetY, -pad + 2, pad - 2) - mapCanvasState.parY) * 0.06;

  if (bg) {
    mapCtx.drawImage(bg, -pad + mapCanvasState.parX, -pad + mapCanvasState.parY, w + pad * 2, h + pad * 2);
  } else {
    mapCtx.fillStyle = '#02050e';
    mapCtx.fillRect(0, 0, w, h);
  }

  // Lightweight foreground twinkle stars with 1.4x parallax depth
  mapCtx.save();
  for (let i = 0; i < TWINKLE_STARS.length; i++) {
    const s = TWINKLE_STARS[i];
    const tx = s.x * w + mapCanvasState.parX * 1.4;
    const ty = s.y * h + mapCanvasState.parY * 1.4;
    const tw = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(state.animTime * s.speed + s.phase));
    mapCtx.globalAlpha = tw * 0.75;
    mapCtx.fillStyle = s.color;
    mapCtx.beginPath();
    mapCtx.arc(tx, ty, s.r, 0, Math.PI * 2);
    mapCtx.fill();
  }
  mapCtx.restore();
}

export function renderMap() {
  if (typeof document === 'undefined') return;
  const mapCanvas = document.getElementById('map');
  if (!mapCanvas) return;
  const wrap = document.getElementById('mapWrap');
  const dpr = getCanvasDpr();
  const cssW = Math.max(1, (wrap && wrap.clientWidth) || mapCanvasState.cssW || mapCanvas.width || 800);
  const cssH = Math.max(1, (wrap && wrap.clientHeight) || mapCanvasState.cssH || mapCanvas.height || 600);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (mapCanvas.width !== targetW || mapCanvas.height !== targetH || mapCanvasState.dpr !== dpr) {
    mapCanvas.width = targetW;
    mapCanvas.height = targetH;
    mapCanvasState.cssW = cssW;
    mapCanvasState.cssH = cssH;
    mapCanvasState.dpr = dpr;
  }

  const mapCtx = mapCanvas.getContext('2d');
  mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawStarfield(mapCtx, cssW, cssH);
  if (!state.G) return;

  if (state.view === 'GALAXY') drawGalaxy(mapCtx, cssW, cssH);
  else drawPlanet(mapCtx, cssW, cssH);
}

// Helper: curved directional arc between two map coordinates
function computeArcControl(x1, y1, x2, y2, bend = 0.16) {
  const mx = (x1 + x2) * 0.5;
  const my = (y1 + y2) * 0.5;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const offset = clamp(len * bend, 14, 42);
  return { cx: mx + nx * offset, cy: my + ny * offset };
}

function quadPoint(x1, y1, cx, cy, x2, y2, t) {
  const u = 1 - t;
  return {
    x: u * u * x1 + 2 * u * t * cx + t * t * x2,
    y: u * u * y1 + 2 * u * t * cy + t * t * y2,
    tx: 2 * u * (cx - x1) + 2 * t * (x2 - cx),
    ty: 2 * u * (cy - y1) + 2 * t * (y2 - cy)
  };
}

function drawReticleBrackets(ctx, x, y, r, color, rot = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  const span = 0.42;
  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI / 2) + Math.PI / 4;
    ctx.beginPath();
    ctx.arc(0, 0, r, a - span, a + span);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawGalaxy(mapCtx, w, h) {
  const G = state.G;
  const selected = state.selected;
  const activeFleet = (selected && selected.type === 'fleet') ? G.fleets[selected.id] : null;
  const canJumpFrom = (activeFleet && activeFleet.owner === 'P' && !activeFleet.moved)
    ? G.systems.find(s => s.id === activeFleet.systemId)
    : null;
  const tAnim = state.animTime || 0;

  // 1. Hyperspace & supply lanes with clear faction/frontline weights
  G.systems.forEach(sys => {
    sys.lanes.forEach(tid => {
      if (sys.id > tid) return;
      const t = G.systems.find(s => s.id === tid);
      if (!t) return;
      const x1 = sys.x / 100 * w, y1 = sys.y / 100 * h;
      const x2 = t.x / 100 * w, y2 = t.y / 100 * h;
      const reachable = canJumpFrom && ((canJumpFrom.id === sys.id && canJumpFrom.lanes.includes(t.id)) || (canJumpFrom.id === t.id && canJumpFrom.lanes.includes(sys.id)));
      const bothVisible = sys.intel !== 'UNKNOWN' && t.intel !== 'UNKNOWN';
      const friendlySupply = bothVisible && sys.owner === 'P' && t.owner === 'P';
      const hostileSupply = bothVisible && sys.owner === 'E' && t.owner === 'E';
      const frontline = bothVisible && (
        (sys.owner === 'P' && (t.owner === 'E' || t.owner === 'C')) ||
        (t.owner === 'P' && (sys.owner === 'E' || sys.owner === 'C'))
      );

      mapCtx.save();
      mapCtx.beginPath();
      mapCtx.moveTo(x1, y1);
      mapCtx.lineTo(x2, y2);
      if (reachable) {
        mapCtx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
        mapCtx.lineWidth = 5.5;
        mapCtx.stroke();
        mapCtx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
        mapCtx.lineWidth = 2.0;
        mapCtx.stroke();
      } else if (friendlySupply) {
        mapCtx.strokeStyle = FACTION_PALETTE.P.lane;
        mapCtx.lineWidth = 2.1;
        mapCtx.stroke();
      } else if (frontline) {
        mapCtx.setLineDash([7, 5]);
        mapCtx.strokeStyle = FACTION_PALETTE.C.lane;
        mapCtx.lineWidth = 1.9;
        mapCtx.stroke();
        mapCtx.setLineDash([]);
      } else if (hostileSupply) {
        mapCtx.strokeStyle = FACTION_PALETTE.E.lane;
        mapCtx.lineWidth = 1.75;
        mapCtx.stroke();
      } else {
        mapCtx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        mapCtx.lineWidth = 1.1;
        mapCtx.stroke();
      }
      mapCtx.restore();
    });
  });

  // 2. Diegetic directional movement arcs & destination ghosts for ready player fleet
  if (canJumpFrom) {
    const sx = canJumpFrom.x / 100 * w;
    const sy = canJumpFrom.y / 100 * h;
    for (const tid of canJumpFrom.lanes) {
      const target = G.systems.find(s => s.id === tid);
      if (!target) continue;
      const tx = target.x / 100 * w;
      const ty = target.y / 100 * h;
      const isHovered = state.hoverNode === target.id;
      const hasEnemy = getFleetsAt(target.id).some(f => f.owner === 'E') || target.owner === 'E';
      const arcCol = hasEnemy ? '#fbbf24' : '#7dd3fc';
      const ctrl = computeArcControl(sx, sy, tx, ty, 0.15);

      mapCtx.save();
      mapCtx.beginPath();
      mapCtx.moveTo(sx, sy);
      mapCtx.quadraticCurveTo(ctrl.cx, ctrl.cy, tx, ty);
      mapCtx.strokeStyle = isHovered ? arcCol : (hasEnemy ? 'rgba(251, 191, 36, 0.45)' : 'rgba(56, 189, 248, 0.45)');
      mapCtx.lineWidth = isHovered ? 2.4 : 1.4;
      mapCtx.setLineDash(isHovered ? [8, 5] : [4, 6]);
      mapCtx.lineDashOffset = -(tAnim * (isHovered ? 38 : 20));
      mapCtx.stroke();
      mapCtx.setLineDash([]);

      // Directional pulse chevron sliding along arc
      const progress = (tAnim * (isHovered ? 0.85 : 0.45)) % 1;
      const pt = quadPoint(sx, sy, ctrl.cx, ctrl.cy, tx, ty, progress);
      const ang = Math.atan2(pt.ty, pt.tx);
      mapCtx.translate(pt.x, pt.y);
      mapCtx.rotate(ang);
      mapCtx.fillStyle = arcCol;
      mapCtx.globalAlpha = isHovered ? 0.95 : 0.65;
      mapCtx.beginPath();
      mapCtx.moveTo(6, 0);
      mapCtx.lineTo(-4.5, -3.5);
      mapCtx.lineTo(-2.5, 0);
      mapCtx.lineTo(-4.5, 3.5);
      mapCtx.closePath();
      mapCtx.fill();
      mapCtx.restore();

      // Destination ghost ship silhouette + ETA/ENGAGE tag on hovered jump target
      if (isHovered) {
        const ghostY = ty - 28;
        const ghostPulse = 0.62 + 0.25 * Math.sin(tAnim * 6);
        mapCtx.save();
        mapCtx.globalAlpha = ghostPulse;
        mapCtx.strokeStyle = arcCol;
        mapCtx.fillStyle = hasEnemy ? 'rgba(251, 191, 36, 0.16)' : 'rgba(56, 189, 248, 0.16)';
        mapCtx.lineWidth = 1.4;
        mapCtx.setLineDash([3, 2]);
        mapCtx.beginPath();
        mapCtx.moveTo(tx + 9, ghostY);
        mapCtx.lineTo(tx - 6, ghostY - 5.5);
        mapCtx.lineTo(tx - 3, ghostY);
        mapCtx.lineTo(tx - 6, ghostY + 5.5);
        mapCtx.closePath();
        mapCtx.fill();
        mapCtx.stroke();
        mapCtx.setLineDash([]);

        const ghostTxt = hasEnemy ? 'JUMP // ENGAGE' : 'JUMP // 1 CYCLE';
        mapCtx.font = 'bold 9px ui-monospace, monospace';
        const gtw = mapCtx.measureText(ghostTxt).width + 10;
        mapCtx.fillStyle = 'rgba(2, 6, 23, 0.88)';
        mapCtx.fillRect(tx - gtw / 2, ghostY - 21, gtw, 13);
        mapCtx.strokeStyle = arcCol;
        mapCtx.lineWidth = 1;
        mapCtx.strokeRect(tx - gtw / 2, ghostY - 21, gtw, 13);
        mapCtx.fillStyle = arcCol;
        mapCtx.textAlign = 'center';
        mapCtx.textBaseline = 'middle';
        mapCtx.fillText(ghostTxt, tx, ghostY - 14.5);
        mapCtx.restore();
      }
    }
  }

  // 3. Curved hyperspace jump wake trails
  if (state.jumpTrails.length) {
    state.jumpTrails.forEach(tr => {
      const alpha = clamp(tr.life / tr.maxLife, 0, 1);
      const x1 = tr.x1 / 100 * w, y1 = tr.y1 / 100 * h;
      const x2 = tr.x2 / 100 * w, y2 = tr.y2 / 100 * h;
      const ctrl = computeArcControl(x1, y1, x2, y2, 0.14);
      mapCtx.save();
      mapCtx.globalAlpha = alpha * 0.35;
      mapCtx.strokeStyle = tr.color || '#38bdf8';
      mapCtx.lineWidth = 6;
      mapCtx.beginPath();
      mapCtx.moveTo(x1, y1);
      mapCtx.quadraticCurveTo(ctrl.cx, ctrl.cy, x2, y2);
      mapCtx.stroke();

      mapCtx.globalAlpha = alpha * 0.9;
      mapCtx.strokeStyle = '#e0f2fe';
      mapCtx.lineWidth = 2;
      mapCtx.beginPath();
      mapCtx.moveTo(x1, y1);
      mapCtx.quadraticCurveTo(ctrl.cx, ctrl.cy, x2, y2);
      mapCtx.stroke();
      mapCtx.restore();
    });
  }

  // 4. Star systems, pulse rings, and diegetic fleet markers with hull/strength pips
  G.systems.forEach(sys => {
    const cx = sys.x / 100 * w, cy = sys.y / 100 * h;
    const isSel = G.selectedSystemId === sys.id;
    const isHover = state.hoverNode === sys.id;
    const isJumpTarget = canJumpFrom && canJumpFrom.lanes.includes(sys.id);
    const fleets = getFleetsAt(sys.id);
    const hasMixedFleets = fleets.some(f => f.owner === 'P') && fleets.some(f => f.owner === 'E');
    const isContested = sys.intel !== 'UNKNOWN' && (sys.owner === 'C' || hasMixedFleets || sys.planets.some(p => p.blockaded));
    const pal = getOwnerPalette(sys.owner, sys.intel);

    // Subtle pulse rings on contested or jump-target systems (no per-frame blur filters)
    if (isContested) {
      const pWave = 0.5 + 0.5 * Math.sin(tAnim * 3.8 + sys.x * 0.1);
      mapCtx.save();
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, 18 + pWave * 8, 0, Math.PI * 2);
      mapCtx.strokeStyle = FACTION_PALETTE.C.main;
      mapCtx.globalAlpha = 0.48 - pWave * 0.32;
      mapCtx.lineWidth = 1.8;
      mapCtx.stroke();
      mapCtx.restore();
    }

    if (isJumpTarget) {
      const jWave = 0.5 + 0.5 * Math.sin(tAnim * 4.5);
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, 20 + jWave * 3.5, 0, Math.PI * 2);
      mapCtx.strokeStyle = isHover ? 'rgba(125, 211, 252, 0.92)' : 'rgba(56, 189, 248, 0.52)';
      mapCtx.lineWidth = isHover ? 2.0 : 1.4;
      mapCtx.stroke();
    }

    // Layered non-blur star halo + crisp faction core
    const baseR = isSel ? 14.5 : 11;
    if (sys.intel !== 'UNKNOWN') {
      mapCtx.fillStyle = pal.halo;
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, baseR + (isSel ? 8 : 5.5), 0, Math.PI * 2);
      mapCtx.fill();
    }

    mapCtx.beginPath();
    mapCtx.arc(cx, cy, baseR, 0, Math.PI * 2);
    mapCtx.fillStyle = pal.main;
    mapCtx.fill();

    // Inner specular core
    if (sys.intel !== 'UNKNOWN') {
      mapCtx.beginPath();
      mapCtx.arc(cx - baseR * 0.22, cy - baseR * 0.22, baseR * 0.42, 0, Math.PI * 2);
      mapCtx.fillStyle = pal.bright;
      mapCtx.fill();
    } else {
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, baseR + 3.5, 0, Math.PI * 2);
      mapCtx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
      mapCtx.setLineDash([3, 3]);
      mapCtx.lineWidth = 1.1;
      mapCtx.stroke();
      mapCtx.setLineDash([]);
    }

    if (isSel) {
      const selPulse = 0.5 + 0.5 * Math.sin(tAnim * 3.2);
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, 18.5, 0, Math.PI * 2);
      mapCtx.strokeStyle = '#ffffff';
      mapCtx.lineWidth = 1.8;
      mapCtx.stroke();
      drawReticleBrackets(mapCtx, cx, cy, 23 + selPulse * 2.2, pal.bright, tAnim * 0.35);
    } else if (isHover) {
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, 16, 0, Math.PI * 2);
      mapCtx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      mapCtx.lineWidth = 1.3;
      mapCtx.stroke();
    }

    if (sys.intel === 'UNKNOWN') {
      mapCtx.fillStyle = '#cbd5e1';
      mapCtx.font = 'bold 11px ui-monospace, monospace';
      mapCtx.textAlign = 'center';
      mapCtx.textBaseline = 'middle';
      mapCtx.fillText('?', cx, cy);
    }

    mapCtx.fillStyle = isSel ? '#ffffff' : '#e2e8f0';
    mapCtx.font = 'bold 11px ui-monospace, monospace';
    mapCtx.textAlign = 'center';
    mapCtx.textBaseline = 'alphabetic';
    mapCtx.fillText(sys.intel === 'UNKNOWN' ? 'UNKNOWN' : sys.name.toUpperCase(), cx, cy + 28);

    // Diegetic fleet markers with ready cue, hull integrity pips, and strength bars
    fleets.forEach((f, i) => {
      const fPal = getOwnerPalette(f.owner);
      const isFleetSel = selected && selected.type === 'fleet' && selected.id === f.id;
      const fx = cx;
      const fy = cy - 28 - i * 24;
      const cargoCount = fleetCargoRegs(f).length;
      const label = `${f.ships.length}S ${summarizeShipsCompact(f.ships)}${cargoCount ? ` +${cargoCount}R` : ''}`;
      mapCtx.font = 'bold 9px ui-monospace, monospace';
      const textW = mapCtx.measureText(label).width;
      const strBars = clamp(Math.ceil(fleetPower(f) / 35), 1, 5);
      const pillW = Math.max(textW + 28, 66);
      const pillH = 20;

      // Pill container
      mapCtx.fillStyle = fPal.pillBg;
      mapCtx.fillRect(fx - pillW / 2, fy - pillH / 2, pillW, pillH);
      mapCtx.strokeStyle = isFleetSel ? '#ffffff' : fPal.main;
      mapCtx.lineWidth = isFleetSel ? 1.8 : 1.2;
      mapCtx.strokeRect(fx - pillW / 2, fy - pillH / 2, pillW, pillH);

      // Ready-to-move diegetic status dot (left edge)
      const dotX = fx - pillW / 2 + 6;
      const dotY = fy - 2.5;
      mapCtx.beginPath();
      mapCtx.arc(dotX, dotY, 2.4, 0, Math.PI * 2);
      mapCtx.fillStyle = f.owner === 'P'
        ? (!f.moved ? (Math.sin(tAnim * 6) > 0 ? '#7dd3fc' : '#38bdf8') : '#475569')
        : fPal.main;
      mapCtx.fill();

      // Label
      mapCtx.fillStyle = isFleetSel ? '#ffffff' : fPal.bright;
      mapCtx.textAlign = 'left';
      mapCtx.textBaseline = 'middle';
      mapCtx.fillText(label, dotX + 6, fy - 2.5);

      // Compact strength bars (right side)
      const barBaseX = fx + pillW / 2 - 4 - strBars * 3;
      for (let b = 0; b < strBars; b++) {
        mapCtx.fillStyle = fPal.main;
        mapCtx.fillRect(barBaseX + b * 3, fy - 6 + (4 - b) * 0.7, 2, 3.5 + b * 0.7);
      }

      // Compact hull integrity pips along bottom edge of marker (max 8 pips)
      const pipShips = f.ships.slice(0, 8);
      const pipW = 5;
      const pipGap = 2;
      const totalPipW = pipShips.length * pipW + Math.max(0, pipShips.length - 1) * pipGap;
      const pipStartX = fx - totalPipW / 2;
      const pipY = fy + 4.5;
      pipShips.forEach((sh, pi) => {
        const ratio = sh.maxHp > 0 ? sh.hp / sh.maxHp : 1;
        mapCtx.fillStyle = ratio > 0.6 ? '#34d399' : ratio > 0.3 ? '#fbbf24' : '#fb7185';
        mapCtx.fillRect(pipStartX + pi * (pipW + pipGap), pipY, pipW, 2.5);
        if (sh.shields > 0) {
          mapCtx.fillStyle = '#bae6fd';
          mapCtx.fillRect(pipStartX + pi * (pipW + pipGap), pipY - 1, pipW, 1);
        }
      });
    });
  });
}

function ensurePlanetSphereCache(planet, theme, radius, dpr) {
  const rInt = Math.max(24, Math.round(radius));
  const key = `${planet.id}|${rInt}|${dpr}`;
  if (planetSphereCache.key === key && planetSphereCache.canvas) return planetSphereCache;

  const pad = 12;
  const size = (rInt + pad) * 2;
  const off = createOffscreenCanvas(size * dpr, size * dpr);
  if (!off) return null;

  const ctx = off.ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cx = size / 2;
  const cy = size / 2;

  // Atmospheric outer ring
  ctx.beginPath();
  ctx.arc(cx, cy, rInt + 5, 0, Math.PI * 2);
  ctx.fillStyle = theme.core || 'rgba(56, 189, 248, 0.12)';
  ctx.fill();

  const grad = ctx.createRadialGradient(cx - rInt * 0.26, cy - rInt * 0.26, rInt * 0.08, cx, cy, rInt);
  grad.addColorStop(0, theme.core);
  grad.addColorStop(1, theme.fill);
  ctx.beginPath();
  ctx.arc(cx, cy, rInt, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle clipped latitude/longitude tactical scanlines
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, rInt - 1, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 1;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.ellipse(cx, cy + i * rInt * 0.28, rInt * 0.98, rInt * 0.18, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, rInt, 0, Math.PI * 2);
  ctx.strokeStyle = theme.stroke;
  ctx.lineWidth = 2;
  ctx.stroke();

  planetSphereCache.key = key;
  planetSphereCache.canvas = off.canvas;
  planetSphereCache.size = size;
  return planetSphereCache;
}

export function drawPlanet(mapCtx, w, h) {
  const G = state.G;
  const selected = state.selected;
  const found = findPlanet(G.activePlanetId);
  if (!found) return;
  const { sys, planet } = found;
  const theme = PLANET_THEMES[planet.id] || { fill: 'rgba(12, 26, 46, 0.85)', stroke: 'rgba(56, 189, 248, 0.35)', core: 'rgba(56, 189, 248, 0.12)' };
  const radius = Math.min(w, h) * 0.38;
  const dpr = mapCanvasState.dpr || 1;
  const tAnim = state.animTime || 0;

  const sphere = ensurePlanetSphereCache(planet, theme, radius, dpr);
  if (sphere && sphere.canvas) {
    mapCtx.drawImage(sphere.canvas, w / 2 - sphere.size / 2, h / 2 - sphere.size / 2, sphere.size, sphere.size);
  } else {
    mapCtx.beginPath();
    mapCtx.arc(w / 2, h / 2, radius, 0, Math.PI * 2);
    mapCtx.fillStyle = theme.fill;
    mapCtx.fill();
    mapCtx.strokeStyle = theme.stroke;
    mapCtx.lineWidth = 2;
    mapCtx.stroke();
  }

  if (sys.intel === 'UNKNOWN') {
    mapCtx.fillStyle = 'rgba(203, 213, 225, 0.85)';
    mapCtx.font = 'bold 13px ui-monospace, monospace';
    mapCtx.textAlign = 'center';
    mapCtx.textBaseline = 'middle';
    mapCtx.fillText('SYSTEM UNSURVEYED // JUMP FLEET TO SCAN', w / 2, h / 2);
    return;
  }

  const activeArmy = (selected && selected.type === 'army') ? planet.armies[selected.id] : null;
  const srcSec = (activeArmy && activeArmy.owner === 'P' && !activeArmy.moved)
    ? planet.sectors.find(s => s.armyId === activeArmy.id)
    : null;

  // Sector supply & assault links with clear tactical weights
  planet.sectors.forEach(s => {
    s.links.forEach(lid => {
      if (s.id > lid) return;
      const t = planet.sectors.find(x => x.id === lid);
      if (!t) return;
      const x1 = s.x / 100 * w, y1 = s.y / 100 * h;
      const x2 = t.x / 100 * w, y2 = t.y / 100 * h;
      const reachable = srcSec && ((srcSec.id === s.id && srcSec.links.includes(t.id)) || (srcSec.id === t.id && srcSec.links.includes(s.id)));
      const friendlySupply = s.owner === 'P' && t.owner === 'P';
      const frontline = (s.owner === 'P' && t.owner === 'E') || (s.owner === 'E' && t.owner === 'P');

      mapCtx.save();
      mapCtx.beginPath();
      mapCtx.moveTo(x1, y1);
      mapCtx.lineTo(x2, y2);
      if (reachable) {
        const hostileTarget = (srcSec.id === s.id ? t.owner : s.owner) === 'E';
        mapCtx.strokeStyle = hostileTarget ? 'rgba(251, 113, 133, 0.82)' : 'rgba(125, 211, 252, 0.82)';
        mapCtx.lineWidth = 2.6;
        mapCtx.setLineDash([7, 4]);
        mapCtx.lineDashOffset = -(tAnim * 28);
        mapCtx.stroke();
        mapCtx.setLineDash([]);
      } else if (friendlySupply) {
        mapCtx.strokeStyle = FACTION_PALETTE.P.lane;
        mapCtx.lineWidth = 2.1;
        mapCtx.stroke();
      } else if (frontline) {
        mapCtx.strokeStyle = FACTION_PALETTE.C.lane;
        mapCtx.lineWidth = 2.0;
        mapCtx.setLineDash([6, 4]);
        mapCtx.stroke();
        mapCtx.setLineDash([]);
      } else {
        mapCtx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        mapCtx.lineWidth = 1.4;
        mapCtx.stroke();
      }
      mapCtx.restore();
    });
  });

  // Sectors with pulse rings for selected/contested nodes and compact regiment health pips
  planet.sectors.forEach(s => {
    const cx = s.x / 100 * w, cy = s.y / 100 * h;
    const pal = getOwnerPalette(s.owner);
    const isSel = selected && ((selected.type === 'sector' && selected.id === s.id) || (selected.type === 'army' && selected.sectorId === s.id));
    const isHover = state.hoverNode === s.id;
    const isMoveTarget = srcSec && srcSec.links.includes(s.id);
    const isFrontlineSector = s.links.some(lid => {
      const nb = planet.sectors.find(x => x.id === lid);
      return nb && nb.owner !== s.owner && nb.owner !== 'N' && s.owner !== 'N';
    });

    if (isFrontlineSector || planet.blockaded) {
      const wave = 0.5 + 0.5 * Math.sin(tAnim * 3.6 + s.x * 0.1);
      mapCtx.save();
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, 26 + wave * 6, 0, Math.PI * 2);
      mapCtx.strokeStyle = planet.blockaded ? FACTION_PALETTE.E.main : FACTION_PALETTE.C.main;
      mapCtx.globalAlpha = 0.36 - wave * 0.24;
      mapCtx.lineWidth = 1.5;
      mapCtx.stroke();
      mapCtx.restore();
    }

    if (isMoveTarget) {
      mapCtx.beginPath();
      mapCtx.arc(cx, cy, 28 + Math.sin(tAnim * 4.5) * 2.5, 0, Math.PI * 2);
      mapCtx.strokeStyle = s.owner === 'E' ? 'rgba(251, 113, 133, 0.78)' : 'rgba(125, 211, 252, 0.78)';
      mapCtx.lineWidth = 1.8;
      mapCtx.stroke();
    }

    mapCtx.beginPath();
    mapCtx.arc(cx, cy, 22, 0, Math.PI * 2);
    mapCtx.fillStyle = pal.main + 'cc';
    mapCtx.fill();
    mapCtx.strokeStyle = isSel ? '#fff' : isHover ? 'rgba(255,255,255,0.7)' : '#030712';
    mapCtx.lineWidth = isSel ? 2.8 : 1.5;
    mapCtx.stroke();

    if (isSel) {
      drawReticleBrackets(mapCtx, cx, cy, 29 + Math.sin(tAnim * 3.2) * 1.5, pal.bright, -tAnim * 0.3);
    }

    mapCtx.fillStyle = '#fff';
    mapCtx.font = 'bold 12px ui-monospace, monospace';
    mapCtx.textAlign = 'center';
    mapCtx.textBaseline = 'middle';
    mapCtx.fillText(SECTOR_TYPES[s.type].code, cx, cy);

    mapCtx.font = 'bold 10px ui-monospace, monospace';
    mapCtx.fillStyle = '#e2e8f0';
    mapCtx.textBaseline = 'alphabetic';
    mapCtx.fillText(s.name.split(' ').pop().toUpperCase(), cx, cy + 34);

    if (s.armyId && planet.armies[s.armyId]) {
      const a = planet.armies[s.armyId];
      const aPal = getOwnerPalette(a.owner);
      const pow = armyPower(a);
      mapCtx.beginPath();
      mapCtx.arc(cx + 16, cy - 16, 10.5, 0, Math.PI * 2);
      mapCtx.fillStyle = aPal.main;
      mapCtx.fill();
      mapCtx.strokeStyle = '#030712';
      mapCtx.lineWidth = 1.5;
      mapCtx.stroke();
      mapCtx.fillStyle = '#030712';
      mapCtx.font = 'bold 9px ui-monospace, monospace';
      mapCtx.textAlign = 'center';
      mapCtx.textBaseline = 'middle';
      mapCtx.fillText(String(pow), cx + 16, cy - 16);

      const comp = summarizeRegsCompact(a.regs);
      const tag = `${a.regs.length} REG (${pow}P): ${comp}`;
      mapCtx.font = 'bold 9px ui-monospace, monospace';
      const tw = mapCtx.measureText(tag).width + 12;
      mapCtx.fillStyle = aPal.pillBg;
      mapCtx.fillRect(cx - tw / 2, cy + 39, tw, 18);
      mapCtx.strokeStyle = aPal.main;
      mapCtx.lineWidth = 1;
      mapCtx.strokeRect(cx - tw / 2, cy + 39, tw, 18);
      mapCtx.fillStyle = aPal.bright;
      mapCtx.textAlign = 'center';
      mapCtx.textBaseline = 'middle';
      mapCtx.fillText(tag, cx, cy + 46);

      // Compact regiment HP pips
      const regs = a.regs.slice(0, 6);
      const pW = 6, pGap = 2;
      const totW = regs.length * pW + Math.max(0, regs.length - 1) * pGap;
      const px0 = cx - totW / 2;
      regs.forEach((rg, ri) => {
        const ratio = rg.maxHp > 0 ? rg.hp / rg.maxHp : 1;
        mapCtx.fillStyle = ratio > 0.6 ? '#34d399' : ratio > 0.3 ? '#fbbf24' : '#fb7185';
        mapCtx.fillRect(px0 + ri * (pW + pGap), cy + 52.5, pW, 2.5);
      });
    }
  });

  const orbitFleets = getFleetsAt(sys.id);
  if (orbitFleets.length) {
    const lines = orbitFleets.map(f => {
      const cargo = fleetCargoRegs(f);
      const cargoTxt = cargo.length ? ` • ${cargo.length} embarked (${summarizeRegsCompact(cargo)})` : '';
      return `${f.owner === 'P' ? '[ALLY]' : '[HOSTILE]'} ${f.name}: ${f.ships.length} ships${cargoTxt}`;
    });
    mapCtx.font = 'bold 10px ui-monospace, monospace';
    const maxW = Math.max(...lines.map(l => mapCtx.measureText(l).width), 140) + 20;
    const bx = w - maxW - 14;
    const by = 12;
    const bh = 22 + lines.length * 16;
    mapCtx.fillStyle = 'rgba(10, 17, 34, 0.9)';
    mapCtx.fillRect(bx, by, maxW, bh);
    mapCtx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    mapCtx.lineWidth = 1;
    mapCtx.strokeRect(bx, by, maxW, bh);
    mapCtx.fillStyle = '#7dd3fc';
    mapCtx.textAlign = 'left';
    mapCtx.textBaseline = 'top';
    mapCtx.fillText('ORBITAL PRESENCE', bx + 10, by + 6);
    lines.forEach((l, idx) => {
      const f = orbitFleets[idx];
      mapCtx.fillStyle = f.owner === 'P' ? '#e2e8f0' : '#fda4af';
      mapCtx.fillText(l, bx + 10, by + 22 + idx * 16);
    });
  }
}

// ============================================================================
// SIDE PANEL INSPECTOR
// ============================================================================
export function renderSide() {
  if (typeof document === 'undefined' || !state.G) return;
  const G = state.G;
  const typeEl = document.getElementById('inspectType');
  const nameEl = document.getElementById('inspectName');
  const metaEl = document.getElementById('inspectMeta');
  const buildEl = document.getElementById('inspectBuild');
  const listEl = document.getElementById('inspectList');
  const actEl = document.getElementById('inspectActions');
  if (!typeEl || !nameEl || !metaEl || !buildEl || !listEl || !actEl) return;
  buildEl.innerHTML = '';
  listEl.innerHTML = '';
  actEl.innerHTML = '';

  document.getElementById('rCredits').textContent = G.resources.P.c;
  document.getElementById('rAlloys').textContent = G.resources.P.a;
  document.getElementById('rManpower').textContent = G.resources.P.m;
  document.getElementById('iCredits').textContent = '+' + G.income.P.c;
  document.getElementById('iAlloys').textContent = '+' + G.income.P.a;
  document.getElementById('iManpower').textContent = '+' + G.income.P.m;

  if (state.view === 'GALAXY') {
    const sys = G.systems.find(s => s.id === G.selectedSystemId) || G.systems[0];
    typeEl.textContent = 'Star System';
    nameEl.textContent = sys.intel === 'UNKNOWN' ? 'Unknown System' : sys.name;
    metaEl.innerHTML = `INTEL: ${sys.intel} // OWNER: ${sys.owner}<br>PLANETS: ${sys.planets.length}`;

    if (sys.intel !== 'UNKNOWN') {
      sys.planets.forEach(p => {
        const div = document.createElement('div');
        div.className = 'list-item';
        const stationed = Object.values(p.armies).map(a => {
          const sec = p.sectors.find(s => s.id === a.sectorId);
          const loc = sec ? sec.name.split(' ').pop() : '?';
          return `${a.owner === 'P' ? '[P]' : '[E]'} ${a.regs.length} reg @ ${loc}`;
        });
        const groundLine = stationed.length ? stationed.join(' • ') : 'No ground armies';
        div.innerHTML = `<div class="row"><span>${p.name}</span><span class="badge ${ownerBadgeClass(p.orbital)}">${p.orbital}</span></div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px">${p.blockaded ? 'BLOCKADED // ' : ''}SECTORS P/E: ${p.sectors.filter(s => s.owner === 'P').length}/${p.sectors.filter(s => s.owner === 'E').length}</div>
          <div style="font-size:10px;color:#cbd5e1;margin-top:3px;font-family:var(--font-mono)">ON PLANET: ${groundLine}</div>`;
        div.onclick = () => {
          G.activePlanetId = p.id;
          state.view = 'PLANET';
          state.selected = null;
          document.querySelectorAll('#viewTabs button').forEach(b => b.classList.toggle('active', b.dataset.view === 'PLANET'));
          render();
        };
        listEl.appendChild(div);
      });

      const pSysFleets = getFleetsAt(sys.id).filter(f => f.owner === 'P');
      if (pSysFleets.length >= 2) {
        const btnMerge = document.createElement('button');
        btnMerge.textContent = `Merge Squadrons (${pSysFleets.length})`;
        btnMerge.onclick = () => mergePlayerFleets(sys.id);
        actEl.appendChild(btnMerge);
      }

      getFleetsAt(sys.id).forEach(f => {
        const isSel = state.selected && state.selected.type === 'fleet' && state.selected.id === f.id;
        const cargo = fleetCargoRegs(f);
        const div = document.createElement('div');
        div.className = 'list-item' + (isSel ? ' selected' : '');
        div.innerHTML = `<div class="row"><span>${f.name} (${f.ships.length})</span><span class="badge ${ownerBadgeClass(f.owner)}">PWR ${fleetPower(f)}</span></div>
          <div style="font-size:10px;color:var(--muted);font-family:var(--font-mono);margin-top:2px">${summarizeShips(f.ships)}${f.moved ? ' • MOVED' : ''}${cargo.length ? ` • <span style="color:var(--emerald)">${cargo.length} embarked</span>` : ''}</div>`;
        div.onclick = () => {
          state.selected = { type: 'fleet', id: f.id };
          selectAllUnitsForCurrent();
          render();
        };
        listEl.appendChild(div);

        if (isSel) {
          if (f.owner === 'P' && f.ships.length > 0) {
            const chosenShips = f.ships.filter(sh => state.selectedUnitIds.has(sh.id));
            if (chosenShips.length === 0) selectAllUnitsForCurrent();
            const curChosen = f.ships.filter(sh => state.selectedUnitIds.has(sh.id));
            const sum = document.createElement('div');
            sum.className = 'sel-summary';
            sum.innerHTML = `<span>MOVE: ${curChosen.length}/${f.ships.length} SHIPS (${summarizeShipsCompact(curChosen) || 'NONE'})</span>`;
            const btns = document.createElement('span');
            btns.className = 'sel-summary-btns';
            const bAll = document.createElement('button'); bAll.textContent = 'All';
            bAll.onclick = ev => { ev.stopPropagation(); f.ships.forEach(sh => state.selectedUnitIds.add(sh.id)); renderSide(); };
            const bNone = document.createElement('button'); bNone.textContent = 'None';
            bNone.onclick = ev => { ev.stopPropagation(); state.selectedUnitIds.clear(); renderSide(); };
            btns.appendChild(bAll); btns.appendChild(bNone);
            sum.appendChild(btns);
            listEl.appendChild(sum);
          }

          const cap = transportCapacity();
          f.ships.forEach(sh => {
            const checked = f.owner !== 'P' || state.selectedUnitIds.has(sh.id);
            const sDiv = document.createElement('div');
            sDiv.className = 'list-item' + (checked ? '' : ' unit-off');
            sDiv.style.marginLeft = '10px';
            sDiv.style.borderLeftColor = f.owner === 'P' ? (checked ? 'var(--sky)' : 'var(--muted)') : 'var(--rose)';
            const cargoTxt = sh.cargo && sh.cargo.length
              ? `<div style="font-size:10px;color:var(--emerald);margin-top:2px;font-family:var(--font-mono)">ON SHIP: ${summarizeRegs(sh.cargo)}</div>`
              : (sh.type === 'TRANSPORT' ? `<div style="font-size:10px;color:var(--muted);margin-top:2px;font-family:var(--font-mono)">ON SHIP: Empty cargo bay (0/${cap})</div>` : '');
            const checkBox = f.owner === 'P' ? `<span class="unit-check">${checked ? '[✓]' : '[ ]'}</span>` : '';
            sDiv.innerHTML = `<div class="row"><span>${checkBox}${sh.name}</span><span style="font-family:var(--font-mono);font-size:10px;color:#94a3b8">${sh.hp}/${sh.maxHp} HP • ${sh.shields} SHD</span></div>${cargoTxt}`;
            if (f.owner === 'P') {
              sDiv.onclick = ev => {
                ev.stopPropagation();
                if (state.selectedUnitIds.has(sh.id)) state.selectedUnitIds.delete(sh.id);
                else state.selectedUnitIds.add(sh.id);
                renderSide();
              };
            }
            listEl.appendChild(sDiv);
          });
        }
      });

      if (state.selected && state.selected.type === 'fleet') {
        const f = G.fleets[state.selected.id];
        if (f && f.owner === 'P') {
          if (!f.moved) {
            const hint = document.createElement('button');
            hint.className = 'hint';
            hint.disabled = true;
            hint.textContent = 'Click highlighted system to jump';
            actEl.appendChild(hint);
          }
          const planet = sys.planets[0];
          if (planet && !getFleetsAt(sys.id).some(ef => ef.owner === 'E')) {
            const btnB = document.createElement('button');
            btnB.textContent = planet.blockaded ? 'Lift Blockade' : 'Blockade';
            btnB.onclick = () => toggleBlockade(f.id, planet.id);
            actEl.appendChild(btnB);

            const btnBomb = document.createElement('button');
            btnBomb.className = 'bad';
            btnBomb.textContent = 'Bombard (+2)';
            btnBomb.disabled = f.acted;
            btnBomb.onclick = () => bombard(f.id, planet.id);
            actEl.appendChild(btnBomb);

            const cargo = f.ships.reduce((s, sh) => s + (sh.cargo ? sh.cargo.length : 0), 0);
            if (cargo > 0) {
              const btnDrop = document.createElement('button');
              btnDrop.className = 'good';
              btnDrop.textContent = `Drop Troops (${cargo})`;
              btnDrop.onclick = () => dropForces(f.id, planet.id);
              actEl.appendChild(btnDrop);
            }
          }
        }
      }

      const canBuild = sys.planets.some(p => !p.blockaded && p.sectors.some(s => s.type === 'SPACEPORT' && s.owner === 'P'))
        && !getFleetsAt(sys.id).some(f => f.owner === 'E');
      if (canBuild) {
        const mod = document.createElement('div');
        mod.className = 'build-module';
        const hull = SHIP_TYPES[state.selectedShipHull];
        const affordable = canAfford('P', hull.cost);

        mod.innerHTML = `
          <div class="build-module-label">
            <span>Orbital Shipyard</span>
            <span style="color:${affordable ? 'var(--emerald)' : 'var(--rose)'}">${affordable ? 'READY' : 'LOW RES'}</span>
          </div>
          <div class="build-controls">
            <select class="tactical-select" id="shipHullSelect"></select>
            <button class="build-btn" id="btnBuildShip"${affordable ? '' : ' disabled'}>Build</button>
          </div>
          <div class="build-specs">${hull.desc} • ${hull.shields} SHD</div>
        `;
        buildEl.appendChild(mod);

        const selEl = mod.querySelector('#shipHullSelect');
        ['CORVETTE', 'CRUISER', 'CARRIER', 'TRANSPORT'].forEach(t => {
          const st = SHIP_TYPES[t];
          const opt = document.createElement('option');
          opt.value = t;
          opt.textContent = `${st.name} (${st.cost.a}A / ${st.cost.c}C)`;
          if (t === state.selectedShipHull) opt.selected = true;
          selEl.appendChild(opt);
        });
        selEl.onchange = () => {
          state.selectedShipHull = selEl.value;
          renderSide();
        };
        mod.querySelector('#btnBuildShip').onclick = () => buildShip(sys.id, state.selectedShipHull);
      }
    }
  } else {
    const found = findPlanet(G.activePlanetId);
    if (!found) return;
    const { sys, planet } = found;
    typeEl.textContent = 'Planetary Surface';
    nameEl.textContent = sys.intel === 'UNKNOWN' ? 'Uncharted World' : planet.name;
    metaEl.innerHTML = sys.intel === 'UNKNOWN'
      ? 'INTEL: UNKNOWN // NO SURFACE TELEMETRY'
      : `ORBIT: ${planet.orbital}${planet.blockaded ? ' // BLOCKADED' : ''}<br>CYCLE ${String(planet.turn).padStart(2, '0')}`;

    if (sys.intel === 'UNKNOWN') {
      const div = document.createElement('div');
      div.className = 'list-item';
      div.innerHTML = `<div class="row"><span>Scanner Lock Required</span><span class="badge n">UNKNOWN</span></div>
        <div style="font-size:11px;color:var(--muted);margin-top:4px">Jump a fleet to this system from the Star Map to reveal planetary sectors.</div>`;
      listEl.appendChild(div);
      return;
    }

    if (state.selected && (state.selected.type === 'sector' || state.selected.type === 'army')) {
      const secId = state.selected.type === 'sector' ? state.selected.id : state.selected.sectorId;
      const sec = planet.sectors.find(s => s.id === secId);
      if (sec) {
        const div = document.createElement('div');
        div.className = 'list-item selected';
        div.innerHTML = `<div class="row"><strong>${sec.name}</strong><span class="badge ${ownerBadgeClass(sec.owner)}">${sec.owner}</span></div>
          <div style="font-size:11px;color:var(--muted)">${SECTOR_TYPES[sec.type].label} // Fort ${sec.fort}</div>`;
        listEl.appendChild(div);

        if (sec.armyId && planet.armies[sec.armyId]) {
          const army = planet.armies[sec.armyId];
          const hdr = document.createElement('div');
          hdr.className = 'list-item';
          hdr.style.borderLeftColor = army.owner === 'P' ? 'var(--sky)' : 'var(--rose)';
          hdr.innerHTML = `<div class="row"><span>ON PLANET: ${army.name}</span><span class="badge ${ownerBadgeClass(army.owner)}">${army.regs.length}/6 REG</span></div>
            <div style="font-size:10px;color:var(--muted);margin-top:2px;font-family:var(--font-mono)">${summarizeRegs(army.regs)} • PWR ${armyPower(army)}${army.moved ? ' • Moved' : ''}</div>`;
          listEl.appendChild(hdr);

          if (army.owner === 'P' && army.regs.length > 0) {
            const chosenRegs = army.regs.filter(r => state.selectedUnitIds.has(r.id));
            if (chosenRegs.length === 0) selectAllUnitsForCurrent();
            const curChosen = army.regs.filter(r => state.selectedUnitIds.has(r.id));
            const sum = document.createElement('div');
            sum.className = 'sel-summary';
            sum.innerHTML = `<span>MOVE: ${curChosen.length}/${army.regs.length} REG (${summarizeRegsCompact(curChosen) || 'NONE'})</span>`;
            const btns = document.createElement('span');
            btns.className = 'sel-summary-btns';
            const bAll = document.createElement('button'); bAll.textContent = 'All';
            bAll.onclick = () => { army.regs.forEach(r => state.selectedUnitIds.add(r.id)); renderSide(); };
            const bNone = document.createElement('button'); bNone.textContent = 'None';
            bNone.onclick = () => { state.selectedUnitIds.clear(); renderSide(); };
            btns.appendChild(bAll); btns.appendChild(bNone);
            sum.appendChild(btns);
            listEl.appendChild(sum);
          }

          army.regs.forEach(r => {
            const checked = army.owner !== 'P' || state.selectedUnitIds.has(r.id);
            const d = document.createElement('div');
            d.className = 'list-item' + (checked ? '' : ' unit-off');
            d.style.marginLeft = '8px';
            d.style.borderLeftColor = army.owner === 'P' ? (checked ? 'var(--sky)' : 'var(--muted)') : 'var(--rose)';
            const checkBox = army.owner === 'P' ? `<span class="unit-check">${checked ? '[✓]' : '[ ]'}</span>` : '';
            d.innerHTML = `<div class="row"><span>${checkBox}${r.name}</span><span style="font-family:var(--font-mono);font-size:10px">${r.hp}/${r.maxHp} HP</span></div>
              <div style="font-size:10px;color:var(--muted);font-family:var(--font-mono)">ATK ${r.atk} • DEF ${r.def} • RNG ${r.range}</div>`;
            if (army.owner === 'P') {
              d.onclick = () => {
                if (state.selectedUnitIds.has(r.id)) state.selectedUnitIds.delete(r.id);
                else state.selectedUnitIds.add(r.id);
                renderSide();
              };
            }
            listEl.appendChild(d);
          });
          if (army.owner === 'P' && !army.moved) {
            const hint = document.createElement('button');
            hint.className = 'hint';
            hint.disabled = true;
            hint.textContent = 'Click adjacent sector to move / split / attack';
            actEl.appendChild(hint);
          }
          if (army.owner === 'P' && (sec.type === 'SPACEPORT' || sec.type === 'LANDING') && !planet.blockaded) {
            const readyFleet = getFleetsAt(sys.id).find(f => f.owner === 'P' && transportFreeSlots(f) > 0);
            if (readyFleet) {
              const btnEmbark = document.createElement('button');
              btnEmbark.className = 'good';
              btnEmbark.textContent = `Embark (${transportFreeSlots(readyFleet)} free)`;
              btnEmbark.onclick = () => embarkForces(planet.id, army.id, readyFleet.id);
              actEl.appendChild(btnEmbark);
            }
          }
        }

        if (sec.type === 'SPACEPORT' && sec.owner === 'P' && !planet.blockaded) {
          const mod = document.createElement('div');
          mod.className = 'build-module';
          const reg = REG_TYPES[state.selectedRegType];
          const regCost = getRegCost(state.selectedRegType);
          const secArmy = sec.armyId ? planet.armies[sec.armyId] : null;
          const armyFull = Boolean(secArmy && secArmy.regs.length >= 6);
          const affordable = canAfford('P', regCost);
          const statusLabel = armyFull ? 'FULL (6/6)' : affordable ? 'READY' : 'LOW RES';
          const statusColor = armyFull ? 'var(--amber)' : affordable ? 'var(--emerald)' : 'var(--rose)';

          mod.innerHTML = `
            <div class="build-module-label">
              <span>Ground Barracks</span>
              <span style="color:${statusColor}">${statusLabel}</span>
            </div>
            <div class="build-controls">
              <select class="tactical-select" id="regTypeSelect"></select>
              <button class="build-btn" id="btnRecruitReg"${affordable && !armyFull ? '' : ' disabled'}>Recruit</button>
            </div>
            <div class="build-specs">${reg.desc} • ${reg.def} DEF</div>
          `;
          buildEl.appendChild(mod);

          const selEl = mod.querySelector('#regTypeSelect');
          Object.keys(REG_TYPES).forEach(t => {
            const rt = REG_TYPES[t];
            const c = getRegCost(t);
            const parts = [`${c.m}M`];
            if (c.a) parts.push(`${c.a}A`);
            if (c.c) parts.push(`${c.c}C`);
            const opt = document.createElement('option');
            opt.value = t;
            opt.textContent = `${rt.name} (${parts.join(' / ')})`;
            if (t === state.selectedRegType) opt.selected = true;
            selEl.appendChild(opt);
          });
          selEl.onchange = () => {
            state.selectedRegType = selEl.value;
            renderSide();
          };
          mod.querySelector('#btnRecruitReg').onclick = () => recruit(planet.id, sec.id, state.selectedRegType);
        }

        if (sec.owner === 'P' && !planet.blockaded) {
          const validKeys = Object.keys(BUILDING_TYPES).filter(k => {
            if (k === 'FORTIFY') return sec.fort < 5;
            return sec.type !== 'CAPITAL' && sec.type !== k;
          });
          if (validKeys.length) {
            if (!validKeys.includes(state.selectedBuilding)) state.selectedBuilding = validKeys[0];
            const bMod = document.createElement('div');
            bMod.className = 'build-module';
            const b = BUILDING_TYPES[state.selectedBuilding];
            const bAfford = canAfford('P', b.cost);
            bMod.innerHTML = `
              <div class="build-module-label">
                <span>Sector Construction</span>
                <span style="color:${bAfford ? 'var(--emerald)' : 'var(--rose)'}">${bAfford ? 'READY' : 'LOW RES'}</span>
              </div>
              <div class="build-controls">
                <select class="tactical-select" id="buildStructureSelect"></select>
                <button class="build-btn" id="btnBuildStructure"${bAfford ? '' : ' disabled'}>Construct</button>
              </div>
              <div class="build-specs">${b.desc}</div>
            `;
            buildEl.appendChild(bMod);

            const bSel = bMod.querySelector('#buildStructureSelect');
            validKeys.forEach(k => {
              const bt = BUILDING_TYPES[k];
              const opt = document.createElement('option');
              opt.value = k;
              opt.textContent = `${bt.name} (${bt.cost.a}A / ${bt.cost.c}C)`;
              if (k === state.selectedBuilding) opt.selected = true;
              bSel.appendChild(opt);
            });
            bSel.onchange = () => {
              state.selectedBuilding = bSel.value;
              renderSide();
            };
            bMod.querySelector('#btnBuildStructure').onclick = () => buildSectorStructure(planet.id, sec.id, state.selectedBuilding);
          }
        }

        const backBtn = document.createElement('button');
        backBtn.textContent = 'All Sectors';
        backBtn.onclick = () => { state.selected = null; render(); };
        actEl.appendChild(backBtn);
      }
    } else {
      const orbitFleets = getFleetsAt(sys.id);
      orbitFleets.forEach(f => {
        const cargo = fleetCargoRegs(f);
        const fDiv = document.createElement('div');
        fDiv.className = 'list-item';
        fDiv.style.borderLeftColor = f.owner === 'P' ? 'var(--emerald)' : 'var(--rose)';
        fDiv.innerHTML = `<div class="row"><span>ORBIT: ${f.name}</span><span class="badge ${ownerBadgeClass(f.owner)}">${f.ships.length} SHIPS</span></div>
          <div style="font-size:10px;color:${cargo.length ? 'var(--emerald)' : 'var(--muted)'};margin-top:2px;font-family:var(--font-mono)">ON SHIPS: ${cargo.length ? `${cargo.length} reg (${summarizeRegs(cargo)})` : 'No embarked troops'}</div>`;
        listEl.appendChild(fDiv);
        if (f.owner === 'P' && cargo.length > 0) {
          const btnDrop = document.createElement('button');
          btnDrop.className = 'good';
          btnDrop.textContent = `Drop Troops from Orbit (${cargo.length})`;
          btnDrop.onclick = () => dropForces(f.id, planet.id);
          actEl.appendChild(btnDrop);
        }
      });

      planet.sectors.forEach(s => {
        const div = document.createElement('div');
        div.className = 'list-item';
        const army = s.armyId ? planet.armies[s.armyId] : null;
        if (army) div.style.borderLeftColor = army.owner === 'P' ? 'var(--sky)' : 'var(--rose)';
        const unitInfo = army
          ? `<div style="font-size:10px;color:${army.owner === 'P' ? 'var(--sky)' : 'var(--rose)'};margin-top:2px;font-family:var(--font-mono)">ON PLANET: ${army.regs.length} reg (${summarizeRegs(army.regs)}) • PWR ${armyPower(army)}</div>`
          : `<div style="font-size:10px;color:var(--muted);margin-top:2px;font-family:var(--font-mono)">Fort ${s.fort} • No stationed troops</div>`;
        div.innerHTML = `<div class="row"><span>[${SECTOR_TYPES[s.type].code}] ${s.name}</span><span class="badge ${ownerBadgeClass(s.owner)}">${s.owner}</span></div>${unitInfo}`;
        div.onclick = () => {
          state.selected = { type: 'sector', id: s.id };
          if (s.armyId) state.selected = { type: 'army', id: s.armyId, sectorId: s.id };
          selectAllUnitsForCurrent();
          render();
        };
        listEl.appendChild(div);
      });
    }
  }
}

export function render() {
  renderMap();
  renderSide();
}

function syncViewTabs(view) {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('#viewTabs button').forEach(b => {
    const active = b.dataset.view === view;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
}

function syncTurnHeader() {
  if (typeof document === 'undefined' || !state.G) return;
  const lbl = document.getElementById('turnLabel');
  if (lbl) {
    lbl.textContent = `CYCLE ${String(state.G.turn).padStart(2, '0')} // ${playerFactionCfg().name.toUpperCase()}`;
  }
}

function syncMenuDismissButton() {
  if (typeof document === 'undefined') return;
  const dismissBtn = document.getElementById('btnDismissMenu');
  if (dismissBtn) {
    const hasCampaign = Boolean(state.G);
    dismissBtn.disabled = !hasCampaign;
    dismissBtn.style.display = hasCampaign ? '' : 'none';
  }
}

function resetCombatVfxState() {
  combatVfx.ref = null;
  combatVfx.lastTime = 0;
  combatVfx.lastFloatCount = 0;
  combatVfx.unitSnap.clear();
  combatVfx.objSnap.clear();
  combatVfx.tracers.length = 0;
  combatVfx.shockwaves.length = 0;
  combatVfx.ticks.length = 0;
  battleBgCache.key = '';
  battleBgCache.canvas = null;
}

export function teardownCombatOverlay(targetView = null) {
  clearLongPress();
  resetCombatInput();
  const wasGround = state.combat && state.combat.kind === 'GROUND';
  state.combat = null;
  resetCombatVfxState();

  if (typeof document !== 'undefined') {
    const combatEl = document.getElementById('combat');
    if (combatEl) combatEl.classList.remove('show');
    const touchEl = document.getElementById('combatTouch');
    if (touchEl) touchEl.classList.remove('active');
    const rosterEl = document.getElementById('combatRoster');
    if (rosterEl) rosterEl.innerHTML = '';
    const moveKnob = document.getElementById('cJoyMoveKnob');
    const aimKnob = document.getElementById('cJoyAimKnob');
    if (moveKnob) moveKnob.style.transform = 'translate(-50%, -50%)';
    if (aimKnob) aimKnob.style.transform = 'translate(-50%, -50%)';
  }

  state.view = targetView || (wasGround ? 'PLANET' : 'GALAXY');
  syncViewTabs(state.view);
}

export function startCampaign(quick = false, faction = 'SOLAR_VANGUARD') {
  teardownCombatOverlay('GALAXY');
  if (typeof document !== 'undefined') {
    const menu = document.getElementById('menu');
    if (menu) menu.classList.remove('show');
  }
  state.G = createCampaign(quick, faction);
  state.enemyTurnPaused = false;
  state.turnInProgress = false;
  state.lastCompletedTurn = 0;
  state.hoverNode = null;
  state.jumpTrails = [];
  refreshSystemIntel();
  refreshIncome();
  state.view = 'GALAXY';
  state.selected = null;
  state.selectedUnitIds.clear();
  state.logLines = [];
  syncViewTabs('GALAXY');
  syncTurnHeader();
  syncMenuDismissButton();
  saveCampaign();
  log(quick
    ? 'Quick Skirmish initialized. Sector intel unlocked and vanguard fleets reinforced.'
    : 'Campaign initialized. Expand from Helios and Aurelia to capture enemy citadels.');
  log('Select a fleet, then click a connected system to jump. Open planets to manage ground forces.');
  render();
}

// ============================================================================
// UI BOOTSTRAP, INPUT BINDINGS & MAIN LOOP
// ============================================================================
let appInitialized = false;
let rafId = null;
let cLongPressTimer = null;
let cLongPressInterval = null;
let cLongPressState = null;

function clearLongPress() {
  clearTimeout(cLongPressTimer);
  clearInterval(cLongPressInterval);
  cLongPressTimer = null;
  cLongPressInterval = null;
  cLongPressState = null;
}

function bindCombatJoystick(padEl, knobEl, isAim) {
  if (!padEl || !knobEl) return;
  let pid = null;
  const maxR = 36;
  const update = (cx, cy) => {
    const rect = padEl.getBoundingClientRect();
    const dx = cx - (rect.left + rect.width / 2);
    const dy = cy - (rect.top + rect.height / 2);
    const d = Math.hypot(dx, dy);
    const cl = Math.min(maxR, d);
    const ang = Math.atan2(dy, dx);
    const kx = d > 4 ? Math.cos(ang) * cl : 0;
    const ky = d > 4 ? Math.sin(ang) * cl : 0;
    knobEl.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;
    if (isAim) {
      cInput.joyAimX = kx / maxR;
      cInput.joyAimY = ky / maxR;
    } else {
      cInput.joyMoveX = kx / maxR;
      cInput.joyMoveY = ky / maxR;
    }
  };
  padEl.addEventListener('pointerdown', e => {
    if (!state.combat) return;
    e.preventDefault();
    sfx.init();
    pid = e.pointerId;
    try { padEl.setPointerCapture(pid); } catch (_) {}
    if (isAim) cInput.joyAimActive = true;
    update(e.clientX, e.clientY);
  });
  padEl.addEventListener('pointermove', e => {
    if (e.pointerId === pid) update(e.clientX, e.clientY);
  });
  const reset = e => {
    if (e.pointerId !== pid) return;
    pid = null;
    knobEl.style.transform = 'translate(-50%, -50%)';
    if (isAim) { cInput.joyAimActive = false; cInput.joyAimX = 0; cInput.joyAimY = 0; }
    else { cInput.joyMoveX = 0; cInput.joyMoveY = 0; }
  };
  padEl.addEventListener('pointerup', reset);
  padEl.addEventListener('pointercancel', reset);
}

function renderCombatRosterDom(combat) {
  if (typeof document === 'undefined' || !combat || combat.headless) return;
  const roster = document.getElementById('combatRoster');
  if (!roster) return;
  roster.innerHTML = '';
  const allies = combat.units.filter(u => u.side === 'P');
  allies.forEach((u, idx) => {
    const chip = document.createElement('button');
    const dead = u.hp <= 0 || u.fled;
    chip.className = 'unit-chip' + (u.id === combat.activeId ? ' active' : '') + (dead ? ' dead' : '');
    chip.disabled = dead;
    const ref = combat.kind === 'NAVAL' ? u.ship : u.reg;
    const name = ref?.name || 'Unit';
    const vRank = ref?.vetRank || 0;
    const vTag = vRank >= 2 ? ' <span style="color:#fbbf24">★★</span>' : vRank === 1 ? ' <span style="color:#38bdf8">★</span>' : '';
    const pct = Math.max(0, Math.min(100, Math.round((u.hp / Math.max(1, u.maxHp)) * 100)));
    chip.innerHTML = `<span>[${idx + 1}] ${name}${vTag}</span><span class="unit-chip-hp"><div style="width:${pct}%"></div></span>`;
    chip.onclick = () => hotSwapUnit(u.id);
    roster.appendChild(chip);
  });
}

function resizeCombatCanvasDom() {
  if (typeof document === 'undefined') return;
  const cCanvas = document.getElementById('combatCanvas');
  if (!cCanvas || !cCanvas.parentElement) return;
  cCanvas.width = Math.max(1, cCanvas.clientWidth || cCanvas.parentElement.clientWidth || 920);
  cCanvas.height = Math.max(1, cCanvas.clientHeight || (cCanvas.parentElement.clientHeight - 120) || 600);
}

function getCombatViewportSizeDom() {
  if (typeof document === 'undefined') return { w: 920, h: 600 };
  const cCanvas = document.getElementById('combatCanvas');
  if (!cCanvas) return { w: 920, h: 600 };
  return { w: cCanvas.width || cCanvas.clientWidth || 920, h: cCanvas.height || cCanvas.clientHeight || 600 };
}

export function initApp() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  window.startCampaign = startCampaign;
  window.teardownCombat = teardownCombatOverlay;
  window.runHeadless = runHeadless;
  window.runBalanceTests = runBalanceTests;
  window.unlockDoctrine = unlockDoctrine;
  window.repairFleet = repairFleet;
  window.repairArmy = repairArmy;
  window.assignFleetCommander = assignFleetCommander;
  window.assignArmyCommander = assignArmyCommander;
  window.DOCTRINES = DOCTRINES;
  window.hasDoctrine = hasDoctrine;
  window.fleetRepairCost = fleetRepairCost;
  window.armyRepairCost = armyRepairCost;

  if (appInitialized) return;
  appInitialized = true;

  registerStateUiHooks({
    onLog: (_msg, lines) => {
      const el = document.getElementById('log');
      if (!el) return;
      el.innerHTML = '';
      for (const line of lines) {
        const div = document.createElement('div');
        div.textContent = line;
        el.appendChild(div);
      }
    },
    onToast: msg => {
      const toast = document.getElementById('cycleToast');
      if (!toast) return;
      toast.textContent = msg;
      toast.classList.add('show');
      clearTimeout(toast._timer);
      toast._timer = setTimeout(() => toast.classList.remove('show'), 2200);
    }
  });

  registerCombatHooks({
    render,
    onCombatLog: msg => {
      const infoEl = document.getElementById('combatInfo');
      if (infoEl) infoEl.textContent = msg;
    },
    onRenderRoster: renderCombatRosterDom,
    onOpenOverlay: (title, sub) => {
      const combatEl = document.getElementById('combat');
      if (combatEl) combatEl.classList.add('show');
      const titleEl = document.getElementById('combatTitle');
      if (titleEl) titleEl.textContent = title;
      const subEl = document.getElementById('combatSub');
      if (subEl) subEl.textContent = sub;
      const endBtn = document.getElementById('btnEndCombat');
      if (endBtn) endBtn.style.display = 'none';
      const autoBtn = document.getElementById('btnAutoResolve');
      if (autoBtn) autoBtn.style.display = '';
      const touchEl = document.getElementById('combatTouch');
      if (touchEl) touchEl.classList.add('active');
    },
    onCombatEnd: () => {
      const endBtn = document.getElementById('btnEndCombat');
      const autoBtn = document.getElementById('btnAutoResolve');
      if (endBtn) endBtn.style.display = '';
      if (autoBtn) autoBtn.style.display = 'none';
    },
    onResizeCanvas: resizeCombatCanvasDom,
    getViewportSize: getCombatViewportSizeDom
  });

  registerStrategyHooks({
    render,
    startNavalCombat,
    startGroundCombat,
    onViewChange: view => syncViewTabs(view),
    onTurnChange: () => syncTurnHeader()
  });

  // Restore namespaced audio preference cleanly
  const prefs = loadPrefs();
  sfx.muted = Boolean(prefs.muted);

  const mapCanvas = document.getElementById('map');
  const cCanvas = document.getElementById('combatCanvas');

  if (mapCanvas) {
    mapCanvas.addEventListener('mousemove', e => {
      if (!state.G || state.combat) return;
      const rect = mapCanvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) / rect.width * 100;
      const my = (e.clientY - rect.top) / rect.height * 100;
      let foundId = null;

      if (state.view === 'GALAXY') {
        let best = 8;
        state.G.systems.forEach(sys => {
          const d = Math.hypot(sys.x - mx, sys.y - my);
          if (d < best) { best = d; foundId = sys.id; }
        });
      } else {
        const found = findPlanet(state.G.activePlanetId);
        if (found) {
          let best = 6;
          found.planet.sectors.forEach(s => {
            const d = Math.hypot(s.x - mx, s.y - my);
            if (d < best) { best = d; foundId = s.id; }
          });
        }
      }
      state.hoverNode = foundId;
      mapCanvas.style.cursor = foundId ? 'pointer' : 'crosshair';
    });

    mapCanvas.addEventListener('click', e => {
      if (!state.G || state.combat) return;
      const G = state.G;
      const rect = mapCanvas.getBoundingClientRect();
      const mx = (e.clientX - rect.left) / rect.width * 100;
      const my = (e.clientY - rect.top) / rect.height * 100;

      if (state.view === 'GALAXY') {
        let closest = null, best = 8;
        G.systems.forEach(sys => {
          const d = Math.hypot(sys.x - mx, sys.y - my);
          if (d < best) { best = d; closest = sys; }
        });
        if (closest) {
          if (state.selected && state.selected.type === 'fleet') {
            const f = G.fleets[state.selected.id];
            if (f && f.owner === 'P' && !f.moved) {
              const home = G.systems.find(s => s.id === f.systemId);
              if (home && home.lanes.includes(closest.id)) {
                moveFleet(f.id, closest.id);
                return;
              }
            }
          }
          G.selectedSystemId = closest.id;
          if (closest.planets.length) G.activePlanetId = closest.planets[0].id;
          state.selected = { type: 'system', id: closest.id };
          render();
        }
      } else {
        const found = findPlanet(G.activePlanetId);
        if (!found || found.sys.intel === 'UNKNOWN') return;
        const planet = found.planet;
        let closest = null, best = 6;
        planet.sectors.forEach(s => {
          const d = Math.hypot(s.x - mx, s.y - my);
          if (d < best) { best = d; closest = s; }
        });
        if (closest) {
          if (state.selected && state.selected.type === 'army') {
            const army = planet.armies[state.selected.id];
            if (army && army.owner === 'P' && !army.moved) {
              const src = planet.sectors.find(s => s.armyId === army.id);
              if (src && src.links.includes(closest.id)) {
                moveArmy(planet, army.id, closest.id);
                return;
              }
            }
          }
          state.selected = { type: 'sector', id: closest.id };
          if (closest.armyId) state.selected = { type: 'army', id: closest.armyId, sectorId: closest.id };
          selectAllUnitsForCurrent();
          render();
        }
      }
    });
  }

  window.addEventListener('keydown', e => {
    const combat = state.combat;
    if (!combat) return;
    cInput.keys[e.code] = true;
    if (e.code === 'Tab') {
      e.preventDefault();
      cycleHotSwap(1);
    } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space' || e.code === 'KeyQ') {
      e.preventDefault();
      const active = combat.units.find(u => u.id === combat.activeId);
      triggerCombatDash(active);
    } else if (e.code >= 'Digit1' && e.code <= 'Digit6') {
      const idx = parseInt(e.code.replace('Digit', ''), 10) - 1;
      const allies = combat.units.filter(u => u.side === 'P');
      if (allies[idx]) hotSwapUnit(allies[idx].id);
    } else if (e.code === 'KeyF' && !combat.winner && combat.kind === 'GROUND') {
      const lead = combat.units.find(u => u.id === combat.activeId && u.hp > 0 && !u.fled);
      const aiAllies = combat.units.filter(u => u.side === 'P' && u.id !== combat.activeId && u.hp > 0 && !u.fled && !u.routing);
      if (lead && aiAllies.length) {
        combat.orders = combat.orders || {};
        aiAllies.forEach((u, i) => {
          const off = groundFormationOffset(i, aiAllies.length, 'HOLD', lead.x, lead.y);
          combat.orders[u.id] = { type: 'HOLD', targetX: lead.x + off.x, targetY: lead.y + off.y, targetUnitId: null };
        });
        sfx.play('swap', 0.7);
        combatLog(`Ordered ${aiAllies.length} units to HOLD toward lead position`);
      }
    }
  });
  window.addEventListener('keyup', e => { cInput.keys[e.code] = false; });

  if (cCanvas) {
    cCanvas.addEventListener('mousemove', e => {
      const rect = cCanvas.getBoundingClientRect();
      cInput.mouseX = e.clientX - rect.left;
      cInput.mouseY = e.clientY - rect.top;
    });
    cCanvas.addEventListener('contextmenu', e => {
      if (!state.combat) return;
      e.preventDefault();
      if (state.combat.winner || state.combat.kind !== 'GROUND') return;
      const rect = cCanvas.getBoundingClientRect();
      triggerGroundOrderAtScreen(e.clientX - rect.left, e.clientY - rect.top);
    });
    cCanvas.addEventListener('pointerdown', e => {
      const combat = state.combat;
      if (!combat || combat.winner || combat.kind !== 'GROUND') return;
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      const rect = cCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      clearLongPress();
      const started = Date.now();
      cLongPressState = { sx, sy, progress: 0 };
      cLongPressInterval = setInterval(() => {
        if (cLongPressState) cLongPressState.progress = Math.min(1, (Date.now() - started) / 400);
      }, 80);
      cLongPressTimer = setTimeout(() => {
        clearLongPress();
        triggerGroundOrderAtScreen(sx, sy);
      }, 400);
    });
    cCanvas.addEventListener('pointermove', e => {
      if (!cLongPressTimer || !cLongPressState) return;
      const rect = cCanvas.getBoundingClientRect();
      if (Math.hypot((e.clientX - rect.left) - cLongPressState.sx, (e.clientY - rect.top) - cLongPressState.sy) > 15) {
        clearLongPress();
      }
    });
    cCanvas.addEventListener('mousedown', e => {
      const combat = state.combat;
      if (!combat || combat.winner) return;
      if (e.button === 0) {
        sfx.init();
        const rect = cCanvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const mmSize = 148, mmX = cCanvas.width - mmSize - 12, mmY = 12;
        if (sx >= mmX && sx <= mmX + mmSize && sy >= mmY && sy <= mmY + mmSize) {
          combat.camX = clamp(((sx - mmX) / mmSize) * ARENA_W, 0, ARENA_W);
          combat.camY = clamp(((sy - mmY) / mmSize) * ARENA_H, 0, ARENA_H);
          combat.camSnapTimer = 1.2;
          return;
        }
        cInput.mouseX = sx;
        cInput.mouseY = sy;
        cInput.mouseDown = true;
      }
    });
  }

  window.addEventListener('pointerup', clearLongPress);
  window.addEventListener('pointercancel', clearLongPress);
  window.addEventListener('mouseup', () => { cInput.mouseDown = false; });

  bindCombatJoystick(document.getElementById('cJoyMove'), document.getElementById('cJoyMoveKnob'), false);
  bindCombatJoystick(document.getElementById('cJoyAim'), document.getElementById('cJoyAimKnob'), true);

  const btnDash = document.getElementById('cBtnDash');
  if (btnDash) {
    btnDash.onclick = () => {
      const combat = state.combat;
      if (!combat || combat.winner) return;
      const active = combat.units.find(u => u.id === combat.activeId);
      triggerCombatDash(active);
    };
  }

  const btnMute = document.getElementById('btnCombatMute');
  if (btnMute) {
    btnMute.textContent = `SFX: ${sfx.muted ? 'OFF' : 'ON'}`;
    btnMute.onclick = e => {
      sfx.muted = !sfx.muted;
      savePrefs({ muted: sfx.muted });
      e.currentTarget.textContent = `SFX: ${sfx.muted ? 'OFF' : 'ON'}`;
    };
  }

  const btnAuto = document.getElementById('btnAutoResolve');
  if (btnAuto) btnAuto.onclick = autoResolveCombat;

  const btnEndCombat = document.getElementById('btnEndCombat');
  if (btnEndCombat) {
    btnEndCombat.onclick = () => {
      sfx.init();
      teardownCombatOverlay();
      render();
    };
  }

  document.querySelectorAll('#viewTabs button').forEach(btn => {
    btn.onclick = () => {
      if (!state.G || state.combat) return;
      state.view = btn.dataset.view;
      syncViewTabs(state.view);
      state.selected = null;
      render();
    };
  });

  const btnEndTurn = document.getElementById('btnEndTurn');
  if (btnEndTurn) btnEndTurn.onclick = endGalacticTurn;

  const btnNew = document.getElementById('btnNew');
  if (btnNew) {
    btnNew.onclick = () => {
      syncMenuDismissButton();
      const menu = document.getElementById('menu');
      if (menu) menu.classList.add('show');
    };
  }

  // Hydrate validated/migrated campaign on reload so Return to Sector works cleanly
  const restored = loadCampaign();
  if (restored) {
    state.G = restored;
    state.enemyTurnPaused = false;
    state.turnInProgress = false;
    state.lastCompletedTurn = Math.max(0, restored.turn - 1);
    refreshSystemIntel();
    refreshIncome();
    syncViewTabs('GALAXY');
    syncTurnHeader();
    log(`Restored saved campaign (Cycle ${String(restored.turn).padStart(2, '0')} // ${playerFactionCfg().name}).`);
    render();
  }
  syncMenuDismissButton();

  // WebView lifecycle safety: flush save on backgrounding & clear stuck inputs on blur
  const flushOnHide = () => {
    clearLongPress();
    resetCombatInput();
    if (state.G && !state.combat) saveCampaign();
  };
  window.addEventListener('blur', () => { clearLongPress(); resetCombatInput(); });
  window.addEventListener('pagehide', flushOnHide);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnHide();
  });

  let lastTs = 0;
  function tick(ts) {
    const dt = lastTs ? Math.min(0.05, Math.max(0, (ts - lastTs) * 0.001)) : 0.016;
    lastTs = ts;
    state.animTime = ts * 0.001;
    if (state.jumpTrails.length) {
      for (const tr of state.jumpTrails) tr.life -= dt;
      state.jumpTrails = state.jumpTrails.filter(tr => tr.life > 0);
    }
    if (state.combat) {
      updateCombat(dt);
      drawCombat(cLongPressState);
    } else {
      renderMap();
    }
    rafId = requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => {
    resizeMap();
    if (state.combat) {
      resizeCombatCanvas();
      drawCombat(cLongPressState);
    }
  });

  resizeMap();
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
}

// Expose window.startCampaign immediately so inline modal onclick buttons never race DOMContentLoaded
if (typeof window !== 'undefined') {
  window.startCampaign = startCampaign;
  window.teardownCombat = teardownCombatOverlay;
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initApp, { once: true });
  } else {
    initApp();
  }
}

