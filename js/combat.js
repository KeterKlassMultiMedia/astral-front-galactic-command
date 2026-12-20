// ============================================================================
// REAL-TIME TWIN-STICK COMBAT ENGINE & HEADLESS BALANCE SIMULATOR
// ============================================================================
import { state, cInput, rand, pick, clamp, uid, log } from './state.js';
import {
  PLANET_THEMES, ARENA_W, ARENA_H, COMBAT_PLAYER_DASH_CD,
  COMBAT_ROUT_THRESHOLD, COMBAT_MATCHUP, DIFFICULTY
} from './data.js';
import { sfx } from './audio.js';
import {
  hasDoctrine, playerFactionCfg, enemyFactionCfg, refreshIncome,
  findPlanet, updateSystemOwner, applyVeterancyPromotion
} from './economy.js';
import { makeShip, makeRegiment, finishEnemyTurn } from './strategy.js';

let uiHooks = {
  render: () => {}
};

export function registerCombatHooks(hooks) {
  uiHooks = { ...uiHooks, ...hooks };
}

export function shipCombatProfile(type) {
  switch (type) {
    case 'CRUISER':     return { speed: 145, range: 410, cd: 0.58, projSpeed: 620, radius: 22, sfx: 'cannon', spread: 1, preferRange: 0.72 };
    case 'CARRIER':     return { speed: 120, range: 430, cd: 0.30, projSpeed: 520, radius: 24, sfx: 'plasma', spread: 1, preferRange: 0.85 };
    case 'TRANSPORT':   return { speed: 155, range: 250, cd: 0.52, projSpeed: 500, radius: 19, sfx: 'laser',  spread: 1, preferRange: 0.55 };
    case 'INTERDICTOR': return { speed: 170, range: 300, cd: 0.50, projSpeed: 560, radius: 17, sfx: 'laser',  spread: 1, preferRange: 0.90 };
    default:            return { speed: 225, range: 330, cd: 0.38, projSpeed: 700, radius: 15, sfx: 'laser',  spread: 1, preferRange: 0.95 };
  }
}

export function regCombatProfile(type) {
  switch (type) {
    case 'SKIRMISHER': return { speed: 210, range: 350, cd: 0.25, projSpeed: 680, radius: 14, sfx: 'laser',  splash: 0,  preferRange: 0.90 };
    case 'MECH':       return { speed: 145, range: 260, cd: 0.16, projSpeed: 560, radius: 18, sfx: 'plasma', splash: 0,  preferRange: 0.65 };
    case 'ARTILLERY':  return { speed: 115, range: 450, cd: 2.10, projSpeed: 460, radius: 17, sfx: 'cannon', splash: 56, preferRange: 1.00 };
    default:           return { speed: 168, range: 250, cd: 0.36, projSpeed: 600, radius: 14, sfx: 'laser',  splash: 0,  preferRange: 0.72 };
  }
}

export function generateCombatArena(kind, planet, defenderSector) {
  const obstacles = [], objectives = [], decorations = [];
  const seed = Math.floor(Math.random() * 0x7fffffff);
  let seedState = seed || 1;
  const random = (min, max) => {
    seedState = (seedState * 1664525 + 1013904223) >>> 0;
    return min + (seedState / 4294967296) * (max - min);
  };
  const integer = (min, max) => Math.floor(random(min, max + 1));
  const clearOf = (x, y, r, pad = 36) =>
    !obstacles.some(o => Math.hypot(o.x - x, o.y - y) < (o.r || 20) + r + pad);

  if (kind === 'NAVAL') {
    const count = integer(9, 15);
    let attempts = 0;
    while (obstacles.length < count && attempts++ < count * 14) {
      const r = random(22, 58), x = random(315, ARENA_W - 315), y = random(105, ARENA_H - 105);
      if (!clearOf(x, y, r, 34)) continue;
      const sides = integer(6, 9), rotation = random(0, Math.PI * 2), verts = [];
      for (let k = 0; k < sides; k++) {
        const a = rotation + k / sides * Math.PI * 2, vr = r * random(0.72, 1.18);
        verts.push({ x: Math.cos(a) * vr, y: Math.sin(a) * vr });
      }
      obstacles.push({ kind: 'ASTEROID', x, y, r, verts, hp: Math.round(145 + r * 3.4), maxHp: Math.round(145 + r * 3.4), destructible: true, seed: obstacles.length });
    }
    const relaySpots = [];
    let relayAttempts = 0;
    while (relaySpots.length < 2 && relayAttempts++ < 100) {
      const x = random(430, 970), y = random(235, 665);
      if (relaySpots.every(q => Math.hypot(q.x - x, q.y - y) > 270) &&
          !obstacles.some(o => Math.hypot(o.x - x, o.y - y) < o.r + 105)) relaySpots.push({ x, y });
    }
    if (relaySpots.length < 2) relaySpots.splice(0, relaySpots.length,
      { x: ARENA_W * 0.5, y: ARENA_H * 0.30 }, { x: ARENA_W * 0.5, y: ARENA_H * 0.70 });
    objectives.push(
      { id: 'obj-0', name: 'Nav Relay Alpha', x: relaySpots[0].x, y: relaySpots[0].y, r: 58, owner: 'N', prog: 0, reinforceTimer: 0 },
      { id: 'obj-1', name: 'Nav Relay Beta',  x: relaySpots[1].x, y: relaySpots[1].y, r: 58, owner: 'N', prog: 0, reinforceTimer: 0 }
    );
  } else {
    const count = integer(8, 13);
    let attempts = 0;
    while (obstacles.filter(o => o.kind === 'RIDGE').length < count && attempts++ < count * 16) {
      const r = random(22, 52), x = random(300, ARENA_W - 300), y = random(105, ARENA_H - 105);
      if (!clearOf(x, y, r, 58)) continue;
      const sides = integer(5, 8), rotation = random(0, Math.PI * 2), verts = [];
      for (let k = 0; k < sides; k++) {
        const a = rotation + k / sides * Math.PI * 2, vr = r * random(0.76, 1.2);
        verts.push({ x: Math.cos(a) * vr, y: Math.sin(a) * vr });
      }
      obstacles.push({ kind: 'RIDGE', x, y, r, verts, rotation, hp: 9999, maxHp: 9999, destructible: false });
    }
    const fort = defenderSector ? (defenderSector.fort || 1) : 1;
    const barricadeCount = Math.max(1, Math.min(6, fort + integer(0, 2)));
    let placed = 0, fortAttempts = 0;
    while (placed < barricadeCount && fortAttempts++ < barricadeCount * 20) {
      const r = random(15, 24), x = random(ARENA_W * 0.64, ARENA_W * 0.84), y = random(ARENA_H * 0.18, ARENA_H * 0.82);
      if (!clearOf(x, y, r, 48)) continue;
      obstacles.push({ kind: 'BARRICADE', x, y, r, angle: random(-0.35, 0.35), hp: 90 + fort * 25, maxHp: 90 + fort * 25, destructible: true });
      placed++;
    }
    let lz = { x: random(ARENA_W * 0.43, ARENA_W * 0.57), y: random(ARENA_H * 0.30, ARENA_H * 0.70) };
    let core = { x: random(ARENA_W * 0.70, ARENA_W * 0.84), y: random(ARENA_H * 0.28, ARENA_H * 0.72) };
    let objAttempts = 0;
    while (objAttempts++ < 80 && (
      Math.hypot(lz.x - core.x, lz.y - core.y) < 280 ||
      obstacles.some(o => Math.hypot(o.x - lz.x, o.y - lz.y) < o.r + 92) ||
      obstacles.some(o => Math.hypot(o.x - core.x, o.y - core.y) < o.r + 100)
    )) {
      lz = { x: random(ARENA_W * 0.43, ARENA_W * 0.57), y: random(ARENA_H * 0.28, ARENA_H * 0.72) };
      core = { x: random(ARENA_W * 0.70, ARENA_W * 0.84), y: random(ARENA_H * 0.25, ARENA_H * 0.75) };
    }
    objectives.push(
      { id: 'obj-0', name: 'Forward LZ',  x: lz.x,   y: lz.y,   r: 62, owner: 'N', prog: 0,    reinforceTimer: 0 },
      { id: 'obj-1', name: 'Sector Core', x: core.x, y: core.y, r: 66, owner: 'E', prog: -100, reinforceTimer: 0 }
    );
    const biome = (PLANET_THEMES[planet?.id] || {}).biome || 'BARREN';
    const decorType = ({
      DESERT: 'DUNE_ROCK', JUNGLE: 'ALIEN_FLORA', ICE: 'ICE_SPIRE',
      INDUSTRIAL: 'INDUSTRIAL_WRECK', CRYSTAL: 'CRYSTAL', DARK: 'OBSIDIAN',
      VOLCANIC: 'LAVA_VENT', URBAN: 'RUIN', BARREN: 'SCRAP'
    })[biome] || 'SCRAP';
    const decorCount = biome === 'JUNGLE' ? 28 : biome === 'DESERT' ? 22 : 18;
    for (let i = 0; i < decorCount; i++) {
      const x = random(35, ARENA_W - 35), y = random(35, ARENA_H - 35);
      if (x < 260 || x > ARENA_W - 260) continue;
      if (objectives.some(o => Math.hypot(o.x - x, o.y - y) < o.r + 35)) continue;
      if (obstacles.some(o => Math.hypot(o.x - x, o.y - y) < o.r + 18)) continue;
      const hazardous = (biome === 'VOLCANIC' && i % 3 === 0) || (biome === 'CRYSTAL' && i % 4 === 0) || (biome === 'INDUSTRIAL' && i % 4 === 1);
      decorations.push({
        kind: decorType, x, y, scale: random(0.65, 1.45), angle: random(0, Math.PI * 2),
        variant: integer(0, 3), hazardous,
        hazardRadius: hazardous ? (biome === 'VOLCANIC' ? 54 : 43) : 0,
        hazardDamage: hazardous ? (biome === 'VOLCANIC' ? 5 : 3) : 0
      });
    }
  }
  return { obstacles, objectives, decorations, seed, width: ARENA_W, height: ARENA_H };
}

export function startNavalCombat(playerFleet, enemyFleet) {
  if (state.combat !== null) {
    log('Warning: ignored duplicate naval combat while engagement is active.');
    return;
  }
  const arena = generateCombatArena('NAVAL', null, null);
  state.combat = {
    kind: 'NAVAL',
    player: JSON.parse(JSON.stringify(playerFleet)),
    enemy: JSON.parse(JSON.stringify(enemyFleet)),
    obstacles: arena.obstacles,
    objectives: arena.objectives,
    decorations: arena.decorations || [],
    layoutSeed: arena.seed,
    units: [],
    projectiles: [],
    particles: [],
    wrecks: [],
    shockwaves: [],
    floatTexts: [],
    strikes: [],
    batteries: [],
    log: [],
    winner: null,
    endReason: '',
    activeId: null,
    camX: ARENA_W * 0.25,
    camY: ARENA_H * 0.5,
    elapsed: 0
  };
  const combat = state.combat;

  combat.player.ships.forEach((s, i) => {
    const prof = shipCombatProfile(s.type);
    const yOff = (i - (combat.player.ships.length - 1) / 2) * 76;
    const cmd = playerFleet.commander;
    const cfg = playerFactionCfg();
    const fMult = cmd?.fireRateMult || 1;
    const sMult = (cmd?.speedMult || 1) * (hasDoctrine('N_ENGINES') ? 1.12 : 1) * (s.type === 'CORVETTE' ? cfg.fastSpeedMult : 1);
    const rMult = cmd?.rangeMult || 1;
    const dmgMult = hasDoctrine('N_WEAPONS') ? 1.15 : 1;
    combat.units.push({
      id: s.id, side: 'P', ship: s,
      x: 190, y: clamp(ARENA_H * 0.5 + yOff, 90, ARENA_H - 90),
      vx: 0, vy: 0, aim: 0,
      hp: s.hp, maxHp: s.maxHp,
      shields: s.shields, maxShields: s.maxShields,
      fire: Math.round(s.fire * dmgMult), speed: prof.speed * sMult, range: prof.range * rMult,
      cdMax: prof.cd / fMult, cd: 0, projSpeed: prof.projSpeed,
      radius: prof.radius, sfx: prof.sfx, spread: prof.spread, splash: 0, preferRange: prof.preferRange,
      dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
    });
  });

  combat.enemy.ships.forEach((s, i) => {
    const prof = shipCombatProfile(s.type);
    const yOff = (i - (combat.enemy.ships.length - 1) / 2) * 76;
    combat.units.push({
      id: s.id, side: 'E', ship: s,
      x: ARENA_W - 190, y: clamp(ARENA_H * 0.5 + yOff, 90, ARENA_H - 90),
      vx: 0, vy: 0, aim: Math.PI,
      hp: s.hp, maxHp: s.maxHp,
      shields: s.shields, maxShields: s.maxShields,
      fire: s.fire, speed: prof.speed * 0.92 * (s.type === 'CORVETTE' ? enemyFactionCfg().fastSpeedMult : 1), range: prof.range,
      cdMax: prof.cd * 1.15, cd: rand(0.4, 0.1), projSpeed: prof.projSpeed,
      radius: prof.radius, sfx: prof.sfx, spread: prof.spread, splash: 0, preferRange: prof.preferRange,
      dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
    });
  });

  const firstP = combat.units.find(u => u.side === 'P');
  combat.activeId = firstP ? firstP.id : null;
  openCombatOverlay('NAVAL ENGAGEMENT', 'REAL-TIME // WASD + MOUSE • Q/SHIFT ACTIVE • R-CLICK ORDERS • TAB SWAP');
  const nCmd = playerFleet.commander ? ` [${playerFleet.commander.name}: ${playerFleet.commander.aura}]` : '';
  combatLog(`Fleets engaged!${nCmd} Relay control calls in light patrol craft; eliminate the enemy fleet to win.`);
}

export function startGroundCombat(planet, attackerArmy, defenderSector) {
  const defenderArmy = defenderSector.armyId ? planet.armies[defenderSector.armyId] : null;
  const defRegs = defenderArmy ? JSON.parse(JSON.stringify(defenderArmy.regs)) :
    [makeRegiment('INFANTRY', 'E'), makeRegiment('SKIRMISHER', 'E')];

  const arena = generateCombatArena('GROUND', planet, defenderSector);
  const fortBonus = (defenderSector.fort || 0) * 2;
  const bombPenalty = planet.bombardment > 0 ? planet.bombardment * 8 : 0;

  state.combat = {
    kind: 'GROUND',
    planet,
    attackerArmy: JSON.parse(JSON.stringify(attackerArmy)),
    defenderSector,
    defenderArmy,
    theme: PLANET_THEMES[planet.id] || null,
    obstacles: arena.obstacles,
    objectives: arena.objectives,
    decorations: arena.decorations || [],
    layoutSeed: arena.seed,
    units: [],
    projectiles: [],
    particles: [],
    wrecks: [],
    shockwaves: [],
    floatTexts: [],
    strikes: [],
    batteries: [],
    log: [],
    winner: null,
    endReason: '',
    activeId: null,
    camX: ARENA_W * 0.25,
    camY: ARENA_H * 0.5,
    elapsed: 0
  };
  const combat = state.combat;

  attackerArmy.regs.forEach((r, i) => {
    const regCopy = JSON.parse(JSON.stringify(r));
    const prof = regCombatProfile(regCopy.type);
    const yOff = (i - (attackerArmy.regs.length - 1) / 2) * 68;
    const cmd = attackerArmy.commander;
    const cfg = playerFactionCfg();
    const fMult = cmd?.fireRateMult || 1;
    const sMult = (cmd?.speedMult || 1) * (regCopy.type === 'SKIRMISHER' ? cfg.fastSpeedMult : 1);
    const rMult = (cmd?.rangeMult || 1) * (hasDoctrine('G_BARRAGE') ? 1.10 : 1);
    const atkMult = hasDoctrine('G_BARRAGE') ? 1.15 : 1;
    combat.units.push({
      id: regCopy.id, side: 'P', reg: regCopy,
      x: 180, y: clamp(ARENA_H * 0.5 + yOff, 90, ARENA_H - 90),
      vx: 0, vy: 0, aim: 0,
      hp: regCopy.hp, maxHp: regCopy.maxHp,
      shields: 0, maxShields: 0,
      fire: Math.round(regCopy.atk * atkMult), def: regCopy.def || 10,
      speed: prof.speed * sMult, range: prof.range * rMult,
      cdMax: prof.cd / fMult, cd: 0, projSpeed: prof.projSpeed,
      radius: prof.radius, sfx: prof.sfx, spread: 1, splash: prof.splash, preferRange: prof.preferRange,
      dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
    });
  });

  defRegs.forEach((r, i) => {
    r.def = (r.def || 10) + fortBonus;
    if (bombPenalty > 0) r.hp = Math.max(10, r.hp - bombPenalty);
    const prof = regCombatProfile(r.type);
    const yOff = (i - (defRegs.length - 1) / 2) * 68;
    combat.units.push({
      id: r.id, side: 'E', reg: r,
      x: ARENA_W - 200, y: clamp(ARENA_H * 0.5 + yOff, 90, ARENA_H - 90),
      vx: 0, vy: 0, aim: Math.PI,
      hp: r.hp, maxHp: r.maxHp,
      shields: 0, maxShields: 0,
      fire: r.atk, def: r.def,
      speed: prof.speed * 0.9 * (r.type === 'SKIRMISHER' ? enemyFactionCfg().fastSpeedMult : 1), range: prof.range,
      cdMax: prof.cd * 1.15, cd: rand(0.4, 0.1), projSpeed: prof.projSpeed,
      radius: prof.radius, sfx: prof.sfx, spread: 1, splash: prof.splash, preferRange: prof.preferRange,
      dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
    });
  });

  if (planet.bombardment > 0) planet.bombardment = 0;

  const adjSectors = (defenderSector.links || []).map(id => planet.sectors.find(s => s.id === id)).filter(Boolean);
  [defenderSector, ...adjSectors].forEach(s => {
    if (s.type === 'BATTERY' && (s.owner === 'P' || s.owner === 'E')) {
      combat.batteries.push({ owner: s.owner, name: s.name, timer: 2.5 });
    }
  });
  const batNote = combat.batteries.length ? ` • BATTERY SUPPORT (${combat.batteries.map(b => b.owner).join('/')})` : '';
  const firstP = combat.units.find(u => u.side === 'P');
  combat.activeId = firstP ? firstP.id : null;
  openCombatOverlay(`GROUND ASSAULT // ${defenderSector.name.toUpperCase()}`, `${(combat.theme?.name || planet.name).toUpperCase()}${batNote} • WASD + MOUSE • Q/SHIFT ACTIVE • R-CLICK ORDERS • TAB SWAP`);
  combatLog(bombPenalty > 0
    ? `Orbital strike weakened defenders (-${bombPenalty} HP)! Secure relay points for militia support. AI squads use terrain; artillery holds long range.`
    : 'Assault underway! Secure relay points for militia support. AI squads use terrain and formations; artillery holds long range.');
}

export function combatLog(msg) {
  const combat = state.combat;
  if (!combat) return;
  combat.log.unshift(msg);
  if (combat.log.length > 30) combat.log.pop();
  if (combat.headless) return;
  const infoEl = document.getElementById('combatInfo');
  if (infoEl) infoEl.textContent = msg;
}

export function renderCombatRoster() {
  const combat = state.combat;
  if (!combat || combat.headless) return;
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

export function hotSwapUnit(id) {
  const combat = state.combat;
  if (!combat || combat.winner) return;
  const u = combat.units.find(x => x.id === id && x.side === 'P' && x.hp > 0 && !x.fled);
  if (!u || u.id === combat.activeId) return;
  combat.activeId = u.id;
  sfx.play('swap', 0.65);
  renderCombatRoster();
  combatLog(`Switched command to ${combat.kind === 'NAVAL' ? u.ship.name : u.reg.name}.`);
}

export function cycleHotSwap(dir = 1) {
  const combat = state.combat;
  if (!combat || combat.winner) return;
  const alive = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.fled);
  if (alive.length <= 1) return;
  const cur = alive.findIndex(u => u.id === combat.activeId);
  const next = alive[(cur + dir + alive.length) % alive.length];
  if (next) hotSwapUnit(next.id);
}

export function openCombatOverlay(title, sub) {
  sfx.init();
  cInput.keys = {};
  document.getElementById('combat').classList.add('show');
  document.getElementById('combatTitle').textContent = title;
  document.getElementById('combatSub').textContent = sub;
  document.getElementById('btnEndCombat').style.display = 'none';
  document.getElementById('btnAutoResolve').style.display = '';
  const touchEl = document.getElementById('combatTouch');
  if (touchEl) touchEl.classList.add('active');
  renderCombatRoster();
  resizeCombatCanvas();
}

export function resizeCombatCanvas() {
  const cCanvas = document.getElementById('combatCanvas');
  if (!cCanvas || !cCanvas.parentElement) return;
  cCanvas.width = cCanvas.clientWidth || cCanvas.parentElement.clientWidth;
  cCanvas.height = cCanvas.clientHeight || (cCanvas.parentElement.clientHeight - 120);
}

export function combatCamTransform() {
  const combat = state.combat;
  const cCanvas = document.getElementById('combatCanvas');
  const w = cCanvas.width, h = cCanvas.height;
  const zoom = Math.min(w / 920, h / 600, 1.15);
  const cx = clamp(combat.camX, (w / 2) / zoom, ARENA_W - (w / 2) / zoom);
  const cy = clamp(combat.camY, (h / 2) / zoom, ARENA_H - (h / 2) / zoom);
  return {
    w, h, zoom,
    cx: ARENA_W < w / zoom ? ARENA_W / 2 : cx,
    cy: ARENA_H < h / zoom ? ARENA_H / 2 : cy
  };
}

export function combatScreenToWorld(sx, sy) {
  const cam = combatCamTransform();
  return {
    x: cam.cx + (sx - cam.w / 2) / cam.zoom,
    y: cam.cy + (sy - cam.h / 2) / cam.zoom
  };
}

export function spawnCombatParticles(x, y, color, count = 8, speed = 130, life = 0.4) {
  const combat = state.combat;
  if (!combat) return;
  for (let i = 0; i < count; i++) {
    if (combat.particles.length > 160) combat.particles.shift();
    const a = Math.random() * Math.PI * 2;
    const sp = speed * rand(1.1, 0.3);
    combat.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, color, r: rand(3.5, 1.5), life, maxLife: life });
  }
}

export function fireCombatUnit(u, ang) {
  const combat = state.combat;
  u.aim = ang;
  u.cd = u.cdMax;
  sfx.play(u.sfx, u.id === combat.activeId ? 0.85 : 0.35, u.side);
  u.muzzleFlash = 0.095;
  u.recoil = 1;

  const count = u.spread || 1;
  const fan = count > 1 ? 0.24 : 0;
  for (let i = 0; i < count; i++) {
    const a = ang + (count > 1 ? ((i / (count - 1)) - 0.5) * fan : 0);
    let dmg = count > 1 ? Math.max(5, Math.round(u.fire * 0.55)) : u.fire;
    const aiAcc = (DIFFICULTY[state.G?.difficulty || 'NORMAL'] || DIFFICULTY.NORMAL).aiAccuracy;
    if (u.side === 'E' && !combat.headless) dmg = Math.max(1, Math.round(dmg * aiAcc));
    combat.projectiles.push({
      x: u.x + Math.cos(a) * (u.radius + 6),
      y: u.y + Math.sin(a) * (u.radius + 6),
      vx: Math.cos(a) * u.projSpeed,
      vy: Math.sin(a) * u.projSpeed,
      side: u.side,
      ownerId: u.id,
      dmg,
      splash: u.splash || 0,
      distLeft: u.range * 1.15,
      color: u.side === 'P' ? '#38bdf8' : '#fb7185',
      weapon: u.sfx || 'laser',
      trail: []
    });
  }
}

export function getUnitActiveInfo(u) {
  if (!u) return { name: 'Dash', cd: COMBAT_PLAYER_DASH_CD };
  return { name: 'Dash', cd: COMBAT_PLAYER_DASH_CD };
}

export function damageCombatUnit(target, dmg, splashX, splashY, attackerId = null) {
  const combat = state.combat;
  if (!combat || target.hp <= 0 || target.invuln > 0) return;
  let actual = dmg;
  if (combat.kind === 'GROUND' && target.def) {
    actual = Math.max(3, dmg - Math.floor(target.def * 0.25));
  }
  if (target.shields > 0) {
    const abs = Math.min(target.shields, actual);
    target.shields -= abs;
    actual -= abs;
  }
  target.hp = Math.max(0, target.hp - actual);
  target.hitFlash = 0.18;
  target.impactPulse = 0.22;
  if (combat.kind === 'NAVAL') {
    target.ship.hp = target.hp;
    target.ship.shields = target.shields;
  } else {
    target.reg.hp = target.hp;
  }
  sfx.play('hit', 0.5, target.side);
  const impactX = splashX ?? target.x;
  const impactY = splashY ?? target.y;
  const impactColor = target.side === 'P' ? '#38bdf8' : '#fb7185';
  spawnCombatParticles(impactX, impactY, impactColor, combat.kind === 'NAVAL' ? 10 : 7, combat.kind === 'NAVAL' ? 155 : 115, 0.34);
  if (actual > 12) spawnCombatParticles(impactX, impactY, '#fbbf24', 4, 95, 0.22);

  if (target.hp <= 0) {
    if (attackerId) {
      const killer = combat.units.find(x => x.id === attackerId);
      const kRef = killer ? (combat.kind === 'NAVAL' ? killer.ship : killer.reg) : null;
      if (kRef) {
        kRef.kills = (kRef.kills || 0) + 1;
        applyVeterancyPromotion(kRef);
      }
    }
    if (combat.kind === 'NAVAL' && target.side === 'E' && state.G?.stats) {
      state.G.stats.shipsSunk++;
    }
    sfx.play('explode', 0.85, target.side);
    if (combat.shockwaves) {
      combat.shockwaves.push({
        x: target.x, y: target.y, r: 5,
        maxR: combat.kind === 'NAVAL' ? target.radius * 4.8 : target.radius * 3.2,
        life: 0.48, maxLife: 0.48,
        color: target.side === 'P' ? '#7dd3fc' : '#fda4af'
      });
    }
    const wreckLife = combat.kind === 'NAVAL' ? 9.5 : 2.4;
    if (combat.kind === 'NAVAL' && combat.wrecks) {
      combat.wrecks.push({
        x: target.x, y: target.y, angle: target.aim || 0,
        r: target.radius * 1.15, side: target.side,
        life: wreckLife, maxLife: wreckLife,
        spin: (Math.random() - 0.5) * 0.55,
        vx: (Math.random() - 0.5) * 24,
        vy: (Math.random() - 0.5) * 24
      });
    }
    spawnCombatParticles(target.x, target.y, '#fbbf24', combat.kind === 'NAVAL' ? 34 : 22, combat.kind === 'NAVAL' ? 275 : 210, combat.kind === 'NAVAL' ? 1.0 : 0.62);
    spawnCombatParticles(target.x, target.y, target.side === 'P' ? '#38bdf8' : '#fb7185', 18, 175, 0.72);
    if (combat.kind === 'NAVAL') spawnCombatParticles(target.x, target.y, '#cbd5e1', 15, 95, 1.35);
    const nm = combat.kind === 'NAVAL' ? target.ship.name : target.reg.name;
    combatLog(`${nm} destroyed!`);
    if (target.id === combat.activeId) {
      const next = combat.units.find(u => u.side === 'P' && u.hp > 0 && !u.fled);
      if (next) {
        combat.activeId = next.id;
        combatLog(`Command transferred to ${combat.kind === 'NAVAL' ? next.ship.name : next.reg.name}!`);
      }
    }
    renderCombatRoster();
  }
}

export function triggerCombatDash(u) {
  if (!u || u.hp <= 0 || u.dashCd > 0) return;
  let dx = u.vx, dy = u.vy;
  if (Math.hypot(dx, dy) < 10) {
    dx = Math.cos(u.aim);
    dy = Math.sin(u.aim);
  } else {
    const l = Math.hypot(dx, dy);
    dx /= l; dy /= l;
  }
  u.dashCd = COMBAT_PLAYER_DASH_CD;
  u.dashTime = 0.18;
  u.invuln = 0.22;
  u.dashVx = dx * 520;
  u.dashVy = dy * 520;
  sfx.play('dash', 0.8);
  spawnCombatParticles(u.x, u.y, '#c084fc', 10, 120, 0.3);
}

const MAX_ACTIVE_OBJECTIVE_REINFORCEMENTS_PER_SIDE = 4;

export function spawnObjectiveReinforcement(obj, side) {
  const combat = state.combat;
  if (!combat || combat.headless) return;
  const activeReinforcements = combat.units.filter(u => u.side === side && u.reinforcement && u.hp > 0 && !u.fled).length;
  if (activeReinforcements >= MAX_ACTIVE_OBJECTIVE_REINFORCEMENTS_PER_SIDE) return;
  const opposingSide = side === 'P' ? 'E' : 'P';
  if (!combat.units.some(u => u.side === opposingSide && u.hp > 0 && !u.fled)) return;
  const id = uid('relay');
  const angle = Math.random() * Math.PI * 2;
  const x = clamp(obj.x + Math.cos(angle) * (obj.r + 24), 35, ARENA_W - 35);
  const y = clamp(obj.y + Math.sin(angle) * (obj.r + 24), 35, ARENA_H - 35);
  if (combat.kind === 'NAVAL') {
    const ship = { id, type: 'FIGHTER', name: side === 'P' ? 'Relay Patrol Fighter' : 'Hegemony Patrol Fighter', hp: 48, maxHp: 48, shields: 0, maxShields: 0, fire: 5, cargo: [] };
    const pr = shipCombatProfile('FIGHTER');
    combat.units.push({
      id, side, ship, reinforcement: true, x, y, vx: 0, vy: 0, aim: side === 'P' ? 0 : Math.PI,
      hp: 48, maxHp: 48, shields: 0, maxShields: 0, fire: 5,
      speed: pr.speed * 0.9, range: pr.range * 0.8, cdMax: pr.cd * 1.35, cd: 0.4,
      projSpeed: pr.projSpeed, radius: 11, sfx: pr.sfx, spread: 1, splash: 0,
      preferRange: pr.preferRange, dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
    });
  } else {
    const reg = { id, type: 'INFANTRY', name: side === 'P' ? 'Relay Militia' : 'Garrison Militia', owner: side, hp: 38, maxHp: 38, atk: 5, def: 4, range: 180 };
    const pr = regCombatProfile('INFANTRY');
    combat.units.push({
      id, side, reg, reinforcement: true, x, y, vx: 0, vy: 0, aim: side === 'P' ? 0 : Math.PI,
      hp: 38, maxHp: 38, shields: 0, maxShields: 0, fire: 5, def: 4,
      speed: pr.speed * 0.82, range: 175, cdMax: pr.cd * 1.4, cd: 0.5,
      projSpeed: pr.projSpeed, radius: 11, sfx: pr.sfx, spread: 1, splash: 0,
      preferRange: pr.preferRange, dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
    });
  }
  combatLog(`${side === 'P' ? 'Friendly' : 'Enemy'} relay sent a light reinforcement unit.`);
  if (side === 'P') renderCombatRoster();
}

export function groundCoverPosition(unit, foe) {
  const combat = state.combat;
  if (!combat || combat.kind !== 'GROUND' || !foe) return null;
  let best = null;
  for (const obstacle of combat.obstacles) {
    if (obstacle.hp <= 0) continue;
    const awayX = obstacle.x - foe.x;
    const awayY = obstacle.y - foe.y;
    const len = Math.hypot(awayX, awayY) || 1;
    const x = clamp(obstacle.x + awayX / len * (obstacle.r + unit.radius + 24), 35, ARENA_W - 35);
    const y = clamp(obstacle.y + awayY / len * (obstacle.r + unit.radius + 24), 35, ARENA_H - 35);
    const travel = Math.hypot(x - unit.x, y - unit.y);
    const foeDistance = Math.hypot(x - foe.x, y - foe.y);
    if (travel > 330 || foeDistance < obstacle.r + unit.radius + 12) continue;
    const blockedByOther = combat.obstacles.some(other => other !== obstacle && other.hp > 0 &&
      Math.hypot(x - other.x, y - other.y) < other.r + unit.radius + 8);
    if (blockedByOther) continue;
    const score = travel - Math.min(foeDistance, 500) * 0.08;
    if (!best || score < best.score) best = { x, y, score };
  }
  return best;
}

export function groundFormationOffset(index, total, type, targetX, targetY) {
  const angle = Math.atan2(targetY - ARENA_H * 0.5, targetX - ARENA_W * 0.5);
  const spacing = type === 'FLANK' ? 72 : 48;
  const side = (index - (total - 1) / 2) * spacing;
  const forward = type === 'FLANK' ? ((index % 2) ? 58 : -58) : 0;
  return {
    x: Math.cos(angle) * forward - Math.sin(angle) * side,
    y: Math.sin(angle) * forward + Math.cos(angle) * side
  };
}

export function issueGroundOrders(worldX, worldY, targetUnitId, targetObjId) {
  const combat = state.combat;
  if (!combat || combat.winner || combat.kind !== 'GROUND') return;
  const aiAllies = combat.units.filter(u => u.side === 'P' && u.id !== combat.activeId && u.hp > 0 && !u.fled && !u.routing);
  if (!aiAllies.length) return;
  combat.orders = combat.orders || {};

  let type = 'FLANK', tx = worldX, ty = worldY, tUnitId = null, label = `(${Math.round(worldX)}, ${Math.round(worldY)})`;
  if (targetUnitId) {
    const enemy = combat.units.find(u => u.id === targetUnitId && u.hp > 0 && !u.fled);
    if (enemy) { type = 'ADVANCE'; tx = enemy.x; ty = enemy.y; tUnitId = enemy.id; label = enemy.reg.name; }
  } else if (targetObjId) {
    const obj = combat.objectives.find(o => o.id === targetObjId);
    if (obj) { type = 'ADVANCE'; tx = obj.x; ty = obj.y; label = obj.name; }
  }

  aiAllies.forEach((u, i) => {
    const off = groundFormationOffset(i, aiAllies.length, type, tx, ty);
    combat.orders[u.id] = {
      type,
      targetX: clamp(tx + off.x, 40, ARENA_W - 40),
      targetY: clamp(ty + off.y, 40, ARENA_H - 40),
      targetUnitId: tUnitId
    };
  });
  sfx.play('swap', 0.7);
  combatLog(`Ordered ${aiAllies.length} units to ${type} toward ${label}`);
}

export function triggerGroundOrderAtScreen(sx, sy) {
  const combat = state.combat;
  if (!combat) return;
  const wPt = combatScreenToWorld(sx, sy);
  const enemy = combat.units.find(u => u.side === 'E' && u.hp > 0 && !u.fled && Math.hypot(u.x - wPt.x, u.y - wPt.y) <= u.radius + 18);
  const obj = !enemy ? combat.objectives.find(o => Math.hypot(o.x - wPt.x, o.y - wPt.y) <= o.r) : null;
  issueGroundOrders(wPt.x, wPt.y, enemy ? enemy.id : null, obj ? obj.id : null);
}

export function updateCombat(dt) {
  const combat = state.combat;
  if (!combat || combat.winner) return;
  combat.elapsed += dt;

  const active = combat.units.find(u => u.id === combat.activeId && u.hp > 0 && !u.fled);
  if (combat.camSnapTimer > 0) {
    combat.camSnapTimer = Math.max(0, combat.camSnapTimer - dt);
  } else if (active) {
    combat.camX += (active.x - combat.camX) * Math.min(1, dt * 8);
    combat.camY += (active.y - combat.camY) * Math.min(1, dt * 8);
  }

  const pLivingCount = combat.units.filter(x => x.side === 'P' && x.hp > 0 && !x.fled).length;
  const eLivingCount = combat.units.filter(x => x.side === 'E' && x.hp > 0 && !x.fled).length;

  // 1. Update units (Active player unit + AI wingmen + Enemy AI)
  for (const u of combat.units) {
    if (u.hp <= 0 || u.fled) continue;
    u.cd = Math.max(0, u.cd - dt);
    u.dashCd = Math.max(0, u.dashCd - dt);
    u.invuln = Math.max(0, u.invuln - dt);
    u.hitFlash = Math.max(0, u.hitFlash - dt);
    u.rallyFlash = Math.max(0, (u.rallyFlash || 0) - dt);
    u.muzzleFlash = Math.max(0, (u.muzzleFlash || 0) - dt);
    u.recoil = Math.max(0, (u.recoil || 0) - dt * 7);
    u.impactPulse = Math.max(0, (u.impactPulse || 0) - dt);

    if (combat.kind === 'GROUND' && (u.terrainHitCd || 0) > 0) u.terrainHitCd = Math.max(0, u.terrainHitCd - dt);
    if (combat.kind === 'GROUND' && !u.invuln && (u.terrainHitCd || 0) <= 0) {
      const hazard = (combat.decorations || []).find(d => d.hazardous && Math.hypot(u.x - d.x, u.y - d.y) < d.hazardRadius + (u.radius || 10));
      if (hazard) {
        u.hp = Math.max(0, u.hp - hazard.hazardDamage);
        u._lastHp = u.hp;
        u.hitFlash = Math.max(u.hitFlash || 0, 0.18);
        u.terrainHitCd = 0.85;
        if (combat.kind === 'GROUND' && u.reg) u.reg.hp = u.hp;
      }
    }

    if (u._lastHp == null) u._lastHp = u.hp;
    if (u.hp < u._lastHp) u.noDmgTime = 0;
    else u.noDmgTime = (u.noDmgTime || 0) + dt;
    u._lastHp = u.hp;

    const mySideCount = u.side === 'P' ? pLivingCount : eLivingCount;
    const foeSideCount = u.side === 'P' ? eLivingCount : pLivingCount;
    const uName = combat.kind === 'NAVAL' ? u.ship.name : u.reg.name;
    if (!u.routing && (u.hp / u.maxHp) < COMBAT_ROUT_THRESHOLD && mySideCount < foeSideCount) {
      u.routing = true;
      u.noDmgTime = 0;
      combatLog(`${uName} routed!`);
    }
    if (u.routing && u.noDmgTime >= 3.0) {
      u.routing = false;
      u.hp = Math.max(u.hp, Math.round(u.maxHp * 0.25));
      u._lastHp = u.hp;
      if (combat.kind === 'NAVAL') u.ship.hp = u.hp;
      else u.reg.hp = u.hp;
      u.rallyFlash = 0.28;
      combatLog(`${uName} rallied!`);
    }

    if (u.routing) {
      const foes = combat.units.filter(o => o.side !== u.side && o.hp > 0 && !o.fled);
      let nearestFoe = null, foeDist = Infinity;
      for (const f of foes) {
        const d = Math.hypot(f.x - u.x, f.y - u.y);
        if (d < foeDist) { foeDist = d; nearestFoe = f; }
      }
      const edgeX = u.side === 'P' ? 12 : ARENA_W - 12;
      let rx = edgeX - u.x, ry = 0;
      if (nearestFoe) {
        rx = rx * 0.65 + (u.x - nearestFoe.x) * 0.35;
        ry = (u.y - nearestFoe.y) * 0.35;
      }
      const ra = Math.atan2(ry, rx);
      u.aim = ra;
      u.vx = Math.cos(ra) * u.speed * 1.35;
      u.vy = Math.sin(ra) * u.speed * 1.35;
    } else if (u.id === combat.activeId) {
      if (u.dashTime > 0) {
        u.dashTime -= dt;
        u.vx = u.dashVx;
        u.vy = u.dashVy;
      } else {
        let mx = (cInput.keys['KeyD'] || cInput.keys['ArrowRight'] ? 1 : 0) - (cInput.keys['KeyA'] || cInput.keys['ArrowLeft'] ? 1 : 0);
        let my = (cInput.keys['KeyS'] || cInput.keys['ArrowDown'] ? 1 : 0) - (cInput.keys['KeyW'] || cInput.keys['ArrowUp'] ? 1 : 0);
        if (mx === 0 && my === 0 && (Math.abs(cInput.joyMoveX) > 0.08 || Math.abs(cInput.joyMoveY) > 0.08)) {
          mx = cInput.joyMoveX;
          my = cInput.joyMoveY;
        }
        const mLen = Math.hypot(mx, my);
        if (mLen > 0.05) {
          const scale = Math.min(1, mLen);
          u.vx = (mx / mLen) * u.speed * scale;
          u.vy = (my / mLen) * u.speed * scale;
        } else {
          u.vx *= 0.78;
          u.vy *= 0.78;
        }
      }

      if (cInput.joyAimActive && Math.hypot(cInput.joyAimX, cInput.joyAimY) > 0.15) {
        u.aim = Math.atan2(cInput.joyAimY, cInput.joyAimX);
        if (u.cd <= 0) fireCombatUnit(u, u.aim);
      } else {
        const wPt = combatScreenToWorld(cInput.mouseX, cInput.mouseY);
        u.aim = Math.atan2(wPt.y - u.y, wPt.x - u.x);
        if (cInput.mouseDown && u.cd <= 0) fireCombatUnit(u, u.aim);
      }
    } else {
      const foes = combat.units.filter(o => o.side !== u.side && o.hp > 0 && !o.fled);
      let nearestFoe = null, foeDist = Infinity;
      for (const f of foes) {
        const d = Math.hypot(f.x - u.x, f.y - u.y);
        if (d < foeDist) { foeDist = d; nearestFoe = f; }
      }

      const ord = (combat.kind === 'GROUND' && u.side === 'P' && combat.orders) ? combat.orders[u.id] : null;
      const uncappedObj = combat.objectives.find(o => o.owner !== u.side);
      let tx = u.x, ty = u.y;
      if (ord) {
        const tgtUnit = ord.targetUnitId ? combat.units.find(x => x.id === ord.targetUnitId && x.hp > 0 && !x.fled) : null;
        if (tgtUnit) { ord.targetX = tgtUnit.x; ord.targetY = tgtUnit.y; }
        else if (ord.targetUnitId) { ord.type = 'HOLD'; ord.targetUnitId = null; }
        const od = Math.hypot(ord.targetX - u.x, ord.targetY - u.y);
        if (ord.type === 'FLANK' && od <= 40) ord.type = 'HOLD';
        if (ord.type === 'ADVANCE') {
          tx = ord.targetX; ty = ord.targetY;
        } else if (ord.type === 'HOLD') {
          if (od > 60) { tx = ord.targetX; ty = ord.targetY; }
        } else {
          tx = ord.targetX; ty = ord.targetY;
        }
        if (nearestFoe) {
          u.aim = Math.atan2(nearestFoe.y - u.y, nearestFoe.x - u.x);
          if (foeDist <= u.range && u.cd <= 0) fireCombatUnit(u, u.aim);
        } else {
          u.aim = Math.atan2(ty - u.y, tx - u.x);
        }
      } else if (nearestFoe && (foeDist < u.range * 1.15 || !uncappedObj)) {
        const ang = Math.atan2(nearestFoe.y - u.y, nearestFoe.x - u.x);
        u.aim = ang;
        const closeTo = u.range * (u.preferRange || 0.72);
        const backOff = closeTo * 0.5;
        if (foeDist > closeTo) {
          tx = nearestFoe.x; ty = nearestFoe.y;
        } else if (foeDist < backOff) {
          tx = u.x - Math.cos(ang) * 80; ty = u.y - Math.sin(ang) * 80;
        }
        if (foeDist <= u.range && u.cd <= 0) {
          fireCombatUnit(u, ang);
        }
      } else if (uncappedObj) {
        tx = uncappedObj.x; ty = uncappedObj.y;
        u.aim = Math.atan2(ty - u.y, tx - u.x);
      }

      if (combat.kind === 'GROUND' && nearestFoe && !ord) {
        const isArtillery = u.reg && u.reg.type === 'ARTILLERY';
        if (isArtillery) {
          const desired = u.range * 0.78;
          if (foeDist < u.range * 0.66 || foeDist > u.range * 0.88) {
            const dx = u.x - nearestFoe.x, dy = u.y - nearestFoe.y;
            const len = Math.hypot(dx, dy) || 1;
            tx = nearestFoe.x + dx / len * desired;
            ty = nearestFoe.y + dy / len * desired;
          }
          u.aim = Math.atan2(nearestFoe.y - u.y, nearestFoe.x - u.x);
        } else if (foeDist < u.range * 1.2) {
          const cover = groundCoverPosition(u, nearestFoe);
          if (cover && Math.hypot(cover.x - u.x, cover.y - u.y) < Math.hypot(tx - u.x, ty - u.y) + 90) {
            tx = cover.x; ty = cover.y;
          }
        }
      }

      const dGoal = Math.hypot(tx - u.x, ty - u.y);
      if (dGoal > 18) {
        const ga = Math.atan2(ty - u.y, tx - u.x);
        const moveScale = combat.kind === 'GROUND' && u.reg && u.reg.type === 'ARTILLERY' ? 0.68 : 0.82;
        u.vx = Math.cos(ga) * u.speed * moveScale;
        u.vy = Math.sin(ga) * u.speed * moveScale;
      } else {
        u.vx *= 0.8;
        u.vy *= 0.8;
      }
    }

    u.x = u.x + u.vx * dt;
    u.y = clamp(u.y + u.vy * dt, u.radius + 16, ARENA_H - u.radius - 16);
    if (u.routing && ((u.side === 'P' && u.x <= u.radius + 20) || (u.side === 'E' && u.x >= ARENA_W - u.radius - 20))) {
      u.fled = true;
      u.routing = false;
      const nm = combat.kind === 'NAVAL' ? u.ship.name : u.reg.name;
      combatLog(`${nm} fled the field`);
      if (u.id === combat.activeId) {
        const next = combat.units.find(x => x.side === 'P' && x.hp > 0 && !x.fled);
        combat.activeId = next ? next.id : null;
      }
      renderCombatRoster();
      continue;
    }
    u.x = clamp(u.x, u.radius + 16, ARENA_W - u.radius - 16);

    for (const o of combat.obstacles) {
      if (o.hp <= 0) continue;
      const d = Math.hypot(u.x - o.x, u.y - o.y);
      const minD = u.radius + o.r;
      if (d < minD && d > 0.01) {
        u.x = o.x + ((u.x - o.x) / d) * minD;
        u.y = o.y + ((u.y - o.y) / d) * minD;
      }
    }
    for (const other of combat.units) {
      if (other.id === u.id || other.hp <= 0) continue;
      const d = Math.hypot(u.x - other.x, u.y - other.y);
      const minD = u.radius + other.radius + 4;
      if (d < minD && d > 0.01) {
        u.x += ((u.x - other.x) / d) * (minD - d) * 0.35;
        u.y += ((u.y - other.y) / d) * (minD - d) * 0.35;
      }
    }
  }

  // 2. Update projectiles
  for (const p of combat.projectiles) {
    const step = Math.hypot(p.vx, p.vy) * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.trail) { p.trail.push({ x: p.x, y: p.y }); if (p.trail.length > 5) p.trail.shift(); }
    p.distLeft -= step;
    if (p.x < 0 || p.x > ARENA_W || p.y < 0 || p.y > ARENA_H) { p.distLeft = 0; continue; }

    for (const o of combat.obstacles) {
      if (o.hp <= 0) continue;
      if (Math.hypot(p.x - o.x, p.y - o.y) <= o.r + 3) {
        if (o.destructible) {
          o.hp -= p.dmg;
          if (o.kind === 'ASTEROID') {
            spawnCombatParticles(p.x, p.y, '#cbd5e1', 7, 105, 0.32);
            if (o.hp <= 0) {
              spawnCombatParticles(o.x, o.y, '#94a3b8', 34, 260, 0.9);
              spawnCombatParticles(o.x, o.y, '#fbbf24', 12, 175, 0.42);
              sfx.play('explode', 0.65);
            }
          } else {
            spawnCombatParticles(p.x, p.y, '#fbbf24', 5, 90, 0.25);
            if (o.hp <= 0) sfx.play('explode', 0.5);
          }
        } else {
          spawnCombatParticles(p.x, p.y, '#94a3b8', 4, 70, 0.2);
        }
        p.distLeft = 0;
        break;
      }
    }
    if (p.distLeft <= 0) continue;

    for (const u of combat.units) {
      if (u.hp <= 0 || u.fled || u.side === p.side) continue;
      if (Math.hypot(p.x - u.x, p.y - u.y) <= u.radius + 5) {
        if (p.splash > 0) {
          for (const su of combat.units) {
            if (su.hp > 0 && !su.fled && su.side !== p.side && Math.hypot(su.x - p.x, su.y - p.y) <= p.splash + su.radius) {
              damageCombatUnit(su, p.dmg, p.x, p.y, p.ownerId);
            }
          }
          spawnCombatParticles(p.x, p.y, '#fbbf24', 14, 160, 0.4);
        } else {
          damageCombatUnit(u, p.dmg, p.x, p.y, p.ownerId);
        }
        p.distLeft = 0;
        break;
      }
    }
  }
  combat.projectiles = combat.projectiles.filter(p => p.distLeft > 0);
  combat.obstacles = combat.obstacles.filter(o => {
    if (o.ttl != null) { o.ttl -= dt; if (o.ttl <= 0) return false; }
    return o.hp > 0;
  });

  // 3. Update Objectives
  for (const obj of combat.objectives) {
    const pIn = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.fled && Math.hypot(u.x - obj.x, u.y - obj.y) <= obj.r + u.radius).length;
    const eIn = combat.units.filter(u => u.side === 'E' && u.hp > 0 && !u.fled && Math.hypot(u.x - obj.x, u.y - obj.y) <= obj.r + u.radius).length;
    if (pIn > 0 && eIn === 0 && obj.owner !== 'P') {
      obj.prog = Math.min(100, obj.prog + 28 * dt);
      if (obj.prog >= 100) {
        obj.owner = 'P';
        sfx.play('capture');
        combatLog(`${obj.name} captured!`);
      }
    } else if (eIn > 0 && pIn === 0 && obj.owner !== 'E') {
      obj.prog = Math.max(-100, obj.prog - 22 * dt);
      if (obj.prog <= -100) {
        obj.owner = 'E';
        obj.reinforceTimer = 0;
        combatLog(`Enemy secured ${obj.name}!`);
      }
    }
    if (obj.owner === 'P' || obj.owner === 'E') {
      obj.reinforceTimer = (obj.reinforceTimer || 0) + dt;
      if (obj.reinforceTimer >= 5) {
        obj.reinforceTimer -= 5;
        spawnObjectiveReinforcement(obj, obj.owner);
      }
    } else {
      obj.reinforceTimer = 0;
    }
  }

  // 3b. Battery support strikes (ground battles)
  if (combat.batteries && combat.batteries.length) {
    for (const bat of combat.batteries) {
      bat.timer -= dt;
      if (bat.timer <= 0) {
        bat.timer = 6.5;
        const targets = combat.units.filter(u => u.side !== bat.owner && u.hp > 0 && !u.fled);
        if (targets.length) {
          const tgt = pick(targets);
          combat.strikes.push({ side: bat.owner, x: tgt.x, y: tgt.y, r: 54, timer: 1.4, maxTimer: 1.4, dmg: 18 });
        }
      }
    }
  }
  if (combat.strikes && combat.strikes.length) {
    for (const st of combat.strikes) {
      st.timer -= dt;
      if (st.timer <= 0) {
        sfx.play('explode', 0.6);
        spawnCombatParticles(st.x, st.y, '#fbbf24', 18, 190, 0.5);
        for (const u of combat.units) {
          if (u.hp > 0 && !u.fled && u.side !== st.side && Math.hypot(u.x - st.x, u.y - st.y) <= st.r + u.radius) {
            damageCombatUnit(u, st.dmg, st.x, st.y);
          }
        }
      }
    }
    combat.strikes = combat.strikes.filter(st => st.timer > 0);
  }

  // 4. Particles, expanding blast fronts, drifting ship wreckage & floating texts
  for (const sw of (combat.shockwaves || [])) { sw.life -= dt; sw.r = sw.maxR * (1 - sw.life / sw.maxLife); }
  combat.shockwaves = (combat.shockwaves || []).filter(sw => sw.life > 0);
  for (const wr of (combat.wrecks || [])) { wr.x += wr.vx * dt; wr.y += wr.vy * dt; wr.angle += wr.spin * dt; wr.vx *= 0.985; wr.vy *= 0.985; wr.life -= dt; }
  combat.wrecks = (combat.wrecks || []).filter(wr => wr.life > 0);
  for (const pt of combat.particles) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vx *= 0.92;
    pt.vy *= 0.92;
    pt.life -= dt;
  }
  combat.particles = combat.particles.filter(pt => pt.life > 0);
  if (combat.floatTexts) {
    for (const ft of combat.floatTexts) { ft.y -= 28 * dt; ft.life -= dt; }
    combat.floatTexts = combat.floatTexts.filter(ft => ft.life > 0);
  }

  // 5. Check Victory / Rout
  const pAlive = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.fled);
  const eAlive = combat.units.filter(u => u.side === 'E' && u.hp > 0 && !u.fled);
  const eFled = combat.units.filter(u => u.side === 'E' && u.fled).length;
  if (eAlive.length === 0) {
    endRealTimeCombat('P', eFled > 0 ? 'Hostiles routed' : 'Enemy force wiped out!');
  } else if (pAlive.length === 0) {
    endRealTimeCombat('E', 'All friendly units lost or fled.');
  }
}

export function endRealTimeCombat(winner, reason) {
  const combat = state.combat;
  if (!combat || combat.winner) return;
  combat.winner = winner;
  combat.endReason = reason;
  if (combat.headless) return;
  cInput.keys = {};
  cInput.mouseDown = false;
  cInput.joyAimActive = false;
  combatLog(`${winner === 'P' ? 'VICTORY' : 'DEFEAT'} — ${reason}`);
  if (winner === 'P' && state.G?.stats) state.G.stats.battlesWon++;
  if (combat.kind === 'NAVAL') finishNaval();
  else finishGround();
}

export function finishNaval() {
  const combat = state.combat;
  const G = state.G;
  if (typeof document !== 'undefined') {
    const endBtn = document.getElementById('btnEndCombat');
    const autoBtn = document.getElementById('btnAutoResolve');
    if (endBtn) endBtn.style.display = '';
    if (autoBtn) autoBtn.style.display = 'none';
  }
  const pf = G.fleets[combat.player.id];
  const ef = G.fleets[combat.enemy.id];
  if (pf) {
    pf.ships = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.reinforcement).map(u => {
      u.ship.hp = Math.max(1, Math.round(u.hp));
      u.ship.shields = Math.max(0, Math.round(u.shields));
      applyVeterancyPromotion(u.ship);
      return u.ship;
    });
    if (!pf.ships.length) delete G.fleets[pf.id];
  }
  if (ef) {
    if (combat.winner === 'P') {
      delete G.fleets[ef.id];
    } else {
      ef.ships = combat.units.filter(u => u.side === 'E' && u.hp > 0 && !u.reinforcement).map(u => {
        u.ship.hp = Math.max(1, Math.round(u.hp));
        u.ship.shields = Math.max(0, Math.round(u.shields));
        return u.ship;
      });
      if (!ef.ships.length) delete G.fleets[ef.id];
    }
  }
  Object.keys(G.fleets).forEach(id => {
    if (!G.fleets[id].ships || G.fleets[id].ships.length === 0) delete G.fleets[id];
  });
  log(combat.winner === 'P' ? `Naval victory! (${combat.endReason})` : `Naval defeat. (${combat.endReason})`);
  if (state.enemyTurnPaused) {
    finishEnemyTurn();
  }
}

export function finishGround() {
  const combat = state.combat;
  const G = state.G;
  if (typeof document !== 'undefined') {
    const endBtn = document.getElementById('btnEndCombat');
    const autoBtn = document.getElementById('btnAutoResolve');
    if (endBtn) endBtn.style.display = '';
    if (autoBtn) autoBtn.style.display = 'none';
  }
  const planet = combat.planet;
  const atk = planet.armies[combat.attackerArmy.id] || combat.attackerArmy;
  const sec = combat.defenderSector;

  atk.regs = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.reinforcement).map(u => {
    u.reg.hp = Math.max(1, Math.round(u.hp));
    applyVeterancyPromotion(u.reg);
    return u.reg;
  });

  if (combat.winner === 'P') {
    if (combat.defenderArmy) delete planet.armies[combat.defenderArmy.id];
    const oldSec = planet.sectors.find(s => s.armyId === atk.id);
    if (oldSec) oldSec.armyId = null;
    sec.owner = 'P';
    if (G?.stats) G.stats.sectorsCaptured++;
    if (atk.regs.length) {
      planet.armies[atk.id] = atk;
      sec.armyId = atk.id;
      atk.sectorId = sec.id;
    } else {
      delete planet.armies[atk.id];
      sec.armyId = null;
    }
    const owners = new Set(planet.sectors.map(s => s.owner));
    planet.orbital = owners.size === 1 ? [...owners][0] : 'C';
    const found = findPlanet(planet.id);
    if (found) updateSystemOwner(found.sys);
    refreshIncome();
    log(`Captured ${sec.name} on ${planet.name}! (${combat.endReason})`);
  } else {
    if (!atk.regs.length) {
      const oldSec = planet.sectors.find(s => s.armyId === atk.id);
      if (oldSec) oldSec.armyId = null;
      delete planet.armies[atk.id];
    }
    if (combat.defenderArmy) {
      combat.defenderArmy.regs = combat.units.filter(u => u.side === 'E' && u.hp > 0 && !u.reinforcement).map(u => {
        u.reg.hp = Math.max(1, Math.round(u.hp));
        return u.reg;
      });
      if (!combat.defenderArmy.regs.length) {
        delete planet.armies[combat.defenderArmy.id];
        sec.armyId = null;
      }
    }
    log(`Assault on ${sec.name} failed.`);
  }
  Object.keys(planet.armies).forEach(id => {
    if (!planet.armies[id].regs || planet.armies[id].regs.length === 0) {
      const s = planet.sectors.find(secItem => secItem.armyId === id);
      if (s) s.armyId = null;
      delete planet.armies[id];
    }
  });
  uiHooks.render();
}

export function autoResolveCombat() {
  sfx.init();
  const combat = state.combat;
  if (!combat || combat.winner) return;
  const kind = combat.kind;
  const table = COMBAT_MATCHUP[kind] || {};
  const pUnits = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.fled);
  const eUnits = combat.units.filter(u => u.side === 'E' && u.hp > 0 && !u.fled);
  const getType = u => kind === 'NAVAL' ? u.ship.type : u.reg.type;
  const mostCommon = arr => {
    const counts = {};
    arr.forEach(u => { const t = getType(u); counts[t] = (counts[t] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const pMain = mostCommon(pUnits);
  const eMain = mostCommon(eUnits);

  const sidePower = (arr, foeMain) => arr.reduce((s, u) => {
    const ut = getType(u);
    const mult = (table[ut] && foeMain && table[ut][foeMain]) || 1.0;
    return s + u.fire * mult + u.hp / 6;
  }, 0);

  let pPow = sidePower(pUnits, eMain);
  let ePow = sidePower(eUnits, pMain);
  const pObjectives = combat.objectives.filter(o => o.owner === 'P').length;
  const eObjectives = combat.objectives.filter(o => o.owner === 'E').length;
  pPow += pObjectives * 7.5;
  ePow += eObjectives * 7.5;

  const avgRange = arr => arr.length ? arr.reduce((s, u) => s + u.range, 0) / arr.length : 0;
  const pAvgR = avgRange(pUnits), eAvgR = avgRange(eUnits);
  if (pAvgR > eAvgR) pPow *= 1.08;
  else if (eAvgR > pAvgR) ePow *= 1.08;

  let win = pPow >= ePow ? 'P' : 'E';
  let upset = false;
  if (Math.random() < 0.05) {
    win = win === 'P' ? 'E' : 'P';
    upset = true;
  }

  const winPow = Math.max(1, win === 'P' ? pPow : ePow);
  const losePow = Math.max(0, win === 'P' ? ePow : pPow);
  const ratio = Math.min(0.88, (losePow / winPow) * rand(0.65, 0.35));

  combat.units.forEach(u => {
    if (u.side === win && u.hp > 0 && !u.fled) {
      u.hp = Math.max(5, Math.floor(u.hp * (1 - ratio)));
      u.shields = 0;
    } else {
      u.hp = 0;
      u.shields = 0;
    }
  });

  const abbr = { CORVETTE: 'CT', CRUISER: 'CR', CARRIER: 'CV', TRANSPORT: 'TR', INTERDICTOR: 'ID', INFANTRY: 'INF', SKIRMISHER: 'SKR', MECH: 'MECH', ARTILLERY: 'ART' };
  const fmtComp = arr => {
    const c = {};
    arr.forEach(u => { const t = getType(u); c[t] = (c[t] || 0) + 1; });
    return Object.entries(c).map(([t, n]) => `${n}${abbr[t] || t}`).join(' ');
  };
  const surv = combat.units.filter(u => u.side === win && u.hp > 0 && !u.fled).length;
  combatLog(`Auto-resolve: ${fmtComp(pUnits)} (PWR ${Math.round(pPow)}) vs ${fmtComp(eUnits)} (PWR ${Math.round(ePow)}) → ${win} wins with ${surv} survivors${upset ? ' (UPSET!)' : ''}.`);
  endRealTimeCombat(win, upset ? 'Auto-resolved tactical upset!' : 'Auto-resolved tactical engagement.');
}

export function runHeadless(engagement) {
  const prevCombat = state.combat;
  const kind = engagement.kind || 'NAVAL';
  const arena = generateCombatArena(kind, null, { fort: 0 });
  state.combat = {
    kind, headless: true,
    obstacles: arena.obstacles, objectives: arena.objectives,
    decorations: arena.decorations || [],
    units: [], projectiles: [], particles: [], wrecks: [], shockwaves: [], floatTexts: [], strikes: [], batteries: [], log: [],
    winner: null, endReason: '', activeId: null,
    camX: ARENA_W * 0.5, camY: ARENA_H * 0.5, elapsed: 0
  };
  const combat = state.combat;
  const spawnSide = (types, side) => {
    types.forEach((t, i) => {
      const yOff = (i - (types.length - 1) / 2) * (kind === 'NAVAL' ? 76 : 68);
      if (kind === 'NAVAL') {
        const s = makeShip(t, side);
        const prof = shipCombatProfile(t);
        combat.units.push({
          id: s.id, side, ship: s,
          x: side === 'P' ? 190 : ARENA_W - 190,
          y: clamp(ARENA_H * 0.5 + yOff, 90, ARENA_H - 90),
          vx: 0, vy: 0, aim: side === 'P' ? 0 : Math.PI,
          hp: s.hp, maxHp: s.maxHp, shields: s.shields, maxShields: s.maxShields,
          fire: s.fire, speed: prof.speed, range: prof.range,
          cdMax: prof.cd, cd: rand(0.2, 0), projSpeed: prof.projSpeed,
          radius: prof.radius, sfx: prof.sfx, spread: prof.spread, splash: 0, preferRange: prof.preferRange,
          dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
        });
      } else {
        const r = makeRegiment(t, side);
        const prof = regCombatProfile(t);
        combat.units.push({
          id: r.id, side, reg: r,
          x: side === 'P' ? 180 : ARENA_W - 200,
          y: clamp(ARENA_H * 0.5 + yOff, 90, ARENA_H - 90),
          vx: 0, vy: 0, aim: side === 'P' ? 0 : Math.PI,
          hp: r.hp, maxHp: r.maxHp, shields: 0, maxShields: 0,
          fire: r.atk, def: r.def || 10, speed: prof.speed, range: prof.range,
          cdMax: prof.cd, cd: rand(0.2, 0), projSpeed: prof.projSpeed,
          radius: prof.radius, sfx: prof.sfx, spread: 1, splash: prof.splash, preferRange: prof.preferRange,
          dashCd: 0, dashTime: 0, dashVx: 0, dashVy: 0, invuln: 0, hitFlash: 0
        });
      }
    });
  };
  spawnSide(engagement.p || [], 'P');
  spawnSide(engagement.e || [], 'E');
  const dt = 1 / 30;
  for (let step = 0; step < 3600 && !combat.winner; step++) {
    updateCombat(dt);
  }
  if (!combat.winner) {
    const pHp = combat.units.filter(u => u.side === 'P' && u.hp > 0 && !u.fled).reduce((s, u) => s + u.hp, 0);
    const eHp = combat.units.filter(u => u.side === 'E' && u.hp > 0 && !u.fled).reduce((s, u) => s + u.hp, 0);
    combat.winner = pHp >= eHp ? 'P' : 'E';
  }
  const result = { winner: combat.winner, elapsed: combat.elapsed, reason: combat.endReason };
  state.combat = prevCombat;
  return result;
}

export function runBalanceTests() {
  const cases = [
    { name: 'A. 1 CRUISER vs 1 CRUISER', expected: 0.50, eng: { kind: 'NAVAL', p: ['CRUISER'], e: ['CRUISER'] } },
    { name: 'B. 2 CORVETTES vs 1 CRUISER', expected: 0.40, eng: { kind: 'NAVAL', p: ['CORVETTE', 'CORVETTE'], e: ['CRUISER'] } },
    { name: 'C. 1 CARRIER vs 1 CRUISER', expected: 0.55, eng: { kind: 'NAVAL', p: ['CARRIER'], e: ['CRUISER'] } },
    { name: 'D. 3 CORVETTES vs 2 CORVETTES', expected: 0.70, eng: { kind: 'NAVAL', p: ['CORVETTE', 'CORVETTE', 'CORVETTE'], e: ['CORVETTE', 'CORVETTE'] } },
    { name: 'E. 4 INFANTRY vs 2 MECH', expected: 0.50, eng: { kind: 'GROUND', p: ['INFANTRY', 'INFANTRY', 'INFANTRY', 'INFANTRY'], e: ['MECH', 'MECH'] } },
    { name: 'F. 2 ARTILLERY vs 3 INFANTRY', expected: 0.40, eng: { kind: 'GROUND', p: ['ARTILLERY', 'ARTILLERY'], e: ['INFANTRY', 'INFANTRY', 'INFANTRY'] } },
    { name: 'G. 6 SKIRMISHERS vs 2 MECH + 2 INFANTRY', expected: 0.55, eng: { kind: 'GROUND', p: ['SKIRMISHER', 'SKIRMISHER', 'SKIRMISHER', 'SKIRMISHER', 'SKIRMISHER', 'SKIRMISHER'], e: ['MECH', 'MECH', 'INFANTRY', 'INFANTRY'] } }
  ];
  const results = cases.map(c => {
    let wins = 0, totalTime = 0;
    for (let i = 0; i < 20; i++) {
      const r = runHeadless(c.eng);
      if (r.winner === 'P') wins++;
      totalTime += r.elapsed;
    }
    const actual = Number((wins / 20).toFixed(2));
    return {
      name: c.name,
      expected: c.expected,
      actual,
      delta: Number((actual - c.expected).toFixed(2)),
      avgDuration: Number((totalTime / 20).toFixed(2))
    };
  });
  console.table(results);
  return results;
}

