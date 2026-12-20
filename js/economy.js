// ============================================================================
// ECONOMY, FACTION CONFIG, FLEET/ARMY HELPERS & TELEMETRY FORMATTERS
// ============================================================================
import { state, safeNum, clampResource, clampInt } from './state.js';
import { SHIP_TYPES, REG_TYPES, SECTOR_TYPES, FACTIONS, DIFFICULTY } from './data.js';

function ensureResourceBucket(G, owner) {
  if (!G || (owner !== 'P' && owner !== 'E')) return null;
  if (!G.resources || typeof G.resources !== 'object') {
    G.resources = { P: { c: 0, a: 0, m: 0 }, E: { c: 0, a: 0, m: 0 } };
  }
  if (!G.resources[owner] || typeof G.resources[owner] !== 'object') {
    G.resources[owner] = { c: 0, a: 0, m: 0 };
  }
  const r = G.resources[owner];
  r.c = clampResource(r.c);
  r.a = clampResource(r.a);
  r.m = clampResource(r.m);
  return r;
}

export function hasDoctrine(id) {
  return Boolean(Array.isArray(state.G?.doctrines) && state.G.doctrines.includes(id));
}

export function playerFactionCfg() {
  const key = state.G?.faction || 'SOLAR_VANGUARD';
  return FACTIONS[key] || FACTIONS.SOLAR_VANGUARD;
}

export function enemyFactionCfg() {
  const key = state.G?.faction === 'IRON_HEGEMONY' ? 'SOLAR_VANGUARD' : 'IRON_HEGEMONY';
  return FACTIONS[key] || FACTIONS.IRON_HEGEMONY;
}

export function transportCapacity() {
  return (SHIP_TYPES.TRANSPORT.cargo || 4) + (hasDoctrine('L_TRANSPORT') ? 2 : 0);
}

export function transportFreeSlots(fleet) {
  if (!fleet || !Array.isArray(fleet.ships)) return 0;
  const cap = transportCapacity();
  return fleet.ships.reduce((sum, sh) => {
    if (!sh || sh.type !== 'TRANSPORT') return sum;
    const used = Array.isArray(sh.cargo) ? sh.cargo.length : 0;
    return sum + Math.max(0, cap - used);
  }, 0);
}

export function getRegCost(type) {
  const base = REG_TYPES[type]?.cost || { c: 0, a: 0, m: 0 };
  if (!hasDoctrine('L_RECRUIT')) {
    return {
      c: clampResource(base.c),
      a: clampResource(base.a),
      m: clampResource(base.m)
    };
  }
  return {
    c: clampResource(Math.round(safeNum(base.c, 0) * 0.85)),
    a: clampResource(Math.round(safeNum(base.a, 0) * 0.85)),
    m: clampResource(Math.round(safeNum(base.m, 0) * 0.85))
  };
}

export function computeIncome(owner) {
  const G = state.G;
  const inc = { c: 0, a: 0, m: 0 };
  if (!G || !Array.isArray(G.systems)) return inc;
  G.systems.forEach(sys => {
    if (!sys || !Array.isArray(sys.planets)) return;
    sys.planets.forEach(p => {
      if (!p || p.blockaded || !Array.isArray(p.sectors)) return;
      p.sectors.forEach(s => {
        if (!s || s.owner !== owner) return;
        const t = SECTOR_TYPES[s.type];
        if (t && t.income) {
          inc.c += safeNum(t.income.c, 0);
          inc.a += safeNum(t.income.a, 0);
          inc.m += safeNum(t.income.m, 0);
        }
      });
    });
  });
  inc.c = clampResource(inc.c);
  inc.a = clampResource(inc.a);
  inc.m = clampResource(inc.m);
  return inc;
}

export function refreshIncome() {
  const G = state.G;
  if (!G) return;
  if (!G.income || typeof G.income !== 'object') {
    G.income = { P: { c: 0, a: 0, m: 0 }, E: { c: 0, a: 0, m: 0 } };
  }
  G.income.P = computeIncome('P');
  if (hasDoctrine('L_ECONOMY')) {
    G.income.P.c = clampResource(Math.round(G.income.P.c * 1.15));
    G.income.P.a = clampResource(Math.round(G.income.P.a * 1.15));
  }
  G.income.E = computeIncome('E');
  const diffMult = safeNum((DIFFICULTY[G.difficulty || 'NORMAL'] || DIFFICULTY.NORMAL).aiIncomeMult, 1);
  G.income.E.c = clampResource(Math.round(G.income.E.c * diffMult));
  G.income.E.a = clampResource(Math.round(G.income.E.a * diffMult));
}

export function applyIncome() {
  const G = state.G;
  if (!G) return;
  refreshIncome();
  ['P', 'E'].forEach(o => {
    const r = ensureResourceBucket(G, o);
    const inc = G.income[o] || { c: 0, a: 0, m: 0 };
    r.c = clampResource(r.c + safeNum(inc.c, 0));
    r.a = clampResource(r.a + safeNum(inc.a, 0));
    r.m = clampResource(r.m + safeNum(inc.m, 0));
  });
}

export function canAfford(owner, cost) {
  const G = state.G;
  if (!G || !cost || typeof cost !== 'object') return false;
  const r = ensureResourceBucket(G, owner);
  if (!r) return false;
  const cc = Math.max(0, safeNum(cost.c, 0));
  const ca = Math.max(0, safeNum(cost.a, 0));
  const cm = Math.max(0, safeNum(cost.m, 0));
  return r.c >= cc && r.a >= ca && r.m >= cm;
}

export function pay(owner, cost) {
  const G = state.G;
  if (!G || !cost || typeof cost !== 'object') return false;
  if (!canAfford(owner, cost)) return false;
  const r = ensureResourceBucket(G, owner);
  r.c = clampResource(r.c - Math.max(0, safeNum(cost.c, 0)));
  r.a = clampResource(r.a - Math.max(0, safeNum(cost.a, 0)));
  r.m = clampResource(r.m - Math.max(0, safeNum(cost.m, 0)));
  return true;
}

export function findPlanet(planetId) {
  const G = state.G;
  if (!G || !planetId || !Array.isArray(G.systems)) return null;
  for (const sys of G.systems) {
    if (!sys || !Array.isArray(sys.planets)) continue;
    const p = sys.planets.find(pl => pl && pl.id === planetId);
    if (p) return { sys, planet: p };
  }
  return null;
}

export function fleetPower(f) {
  if (!f || !Array.isArray(f.ships) || !f.ships.length) return 0;
  return f.ships.reduce((s, sh) => {
    if (!sh) return s;
    return s + Math.max(0, safeNum(sh.fire, 0)) + Math.floor(Math.max(0, safeNum(sh.hp, 0)) / 10);
  }, 0);
}

export function armyPower(army) {
  if (!army || !Array.isArray(army.regs) || !army.regs.length) return 0;
  return army.regs.reduce((s, r) => {
    if (!r) return s;
    return s + Math.max(0, safeNum(r.atk, 0)) + Math.floor(Math.max(0, safeNum(r.hp, 0)) / 5);
  }, 0);
}

export function getFleetsAt(systemId) {
  const G = state.G;
  if (!G || !systemId || !G.fleets || typeof G.fleets !== 'object') return [];
  return Object.values(G.fleets).filter(
    f => f && f.systemId === systemId && Array.isArray(f.ships) && f.ships.length > 0
  );
}

export function gravityLockedBy(fleet) {
  if (!fleet || !fleet.systemId) return null;
  const hostiles = getFleetsAt(fleet.systemId).filter(f => f.owner !== fleet.owner);
  for (const hf of hostiles) {
    const interdictor = hf.ships.find(sh => sh && sh.type === 'INTERDICTOR' && safeNum(sh.hp, 0) > 0);
    if (interdictor) return interdictor.name || hf.name;
  }
  return null;
}

export function updateSystemOwner(sys) {
  if (!sys || !Array.isArray(sys.planets) || !sys.planets.length) return;
  const owners = new Set(sys.planets.map(p => p.orbital || 'N'));
  if (owners.size === 1) sys.owner = [...owners][0];
  else sys.owner = 'C';
}

export function refreshSystemIntel() {
  const G = state.G;
  if (!G || !Array.isArray(G.systems)) return;
  G.systems.forEach(sys => {
    if (!sys) return;
    const hasPlayerFleet = getFleetsAt(sys.id).some(f => f.owner === 'P');
    const hasPlayerSector = Array.isArray(sys.planets) && sys.planets.some(
      p => Array.isArray(p.sectors) && p.sectors.some(s => s.owner === 'P')
    );
    if (sys.owner === 'P' || hasPlayerFleet || hasPlayerSector) {
      sys.intel = 'VISIBLE';
      sys.lastSeenTurn = clampInt(G.turn, 1, 99999, 1);
    }
  });
}

export function performCycleRefit() {
  const G = state.G;
  if (!G || !Array.isArray(G.systems)) return;
  G.systems.forEach(sys => {
    if (!sys || !Array.isArray(sys.planets)) return;
    const hasFriendlyPort = sys.planets.some(
      p => p && !p.blockaded && Array.isArray(p.sectors) && p.sectors.some(s => s.type === 'SPACEPORT' && s.owner === 'P')
    );
    if (hasFriendlyPort && !getFleetsAt(sys.id).some(f => f.owner === 'E')) {
      getFleetsAt(sys.id).filter(f => f.owner === 'P').forEach(f => {
        f.ships.forEach(sh => {
          const maxHp = Math.max(1, safeNum(sh.maxHp, 100));
          const maxShd = Math.max(0, safeNum(sh.maxShields, 0));
          sh.maxHp = maxHp;
          sh.maxShields = maxShd;
          sh.shields = maxShd;
          sh.hp = Math.min(maxHp, Math.max(1, safeNum(sh.hp, maxHp)) + Math.ceil(maxHp * 0.1));
        });
      });
    }
  });
}

export function fleetRepairCost(fleet) {
  if (!fleet || !Array.isArray(fleet.ships) || !fleet.ships.length) return null;
  let missingHp = 0;
  let missingShd = 0;
  fleet.ships.forEach(sh => {
    if (!sh) return;
    const maxHp = Math.max(1, safeNum(sh.maxHp, 1));
    const maxShd = Math.max(0, safeNum(sh.maxShields, 0));
    missingHp += Math.max(0, maxHp - safeNum(sh.hp, maxHp));
    missingShd += Math.max(0, maxShd - safeNum(sh.shields, maxShd));
  });
  if (missingHp === 0 && missingShd === 0) return null;
  return {
    c: clampResource(Math.max(5, Math.ceil((missingHp + missingShd * 0.5) * 0.25))),
    a: clampResource(Math.max(5, Math.ceil(missingHp * 0.35))),
    m: 0
  };
}

export function armyRepairCost(army) {
  if (!army || !Array.isArray(army.regs) || !army.regs.length) return null;
  let missingHp = 0;
  army.regs.forEach(r => {
    if (!r) return;
    const maxHp = Math.max(1, safeNum(r.maxHp, 1));
    missingHp += Math.max(0, maxHp - safeNum(r.hp, maxHp));
  });
  if (missingHp === 0) return null;
  return {
    c: clampResource(Math.max(5, Math.ceil(missingHp * 0.15))),
    a: 0,
    m: clampResource(Math.max(5, Math.ceil(missingHp * 0.2)))
  };
}

export function applyVeterancyPromotion(unitRef) {
  if (!unitRef) return false;
  unitRef.battles = clampInt(unitRef.battles, 0, 9999, 0) + 1;
  unitRef.kills = clampInt(unitRef.kills, 0, 9999, 0);
  const curRank = clampInt(unitRef.vetRank, 0, 2, 0);
  const targetRank = (unitRef.kills >= 3 || unitRef.battles >= 3) ? 2 : (unitRef.kills >= 1 || unitRef.battles >= 1) ? 1 : 0;
  if (targetRank > curRank) {
    unitRef.vetRank = targetRank;
    if (typeof unitRef.fire === 'number' && Number.isFinite(unitRef.fire)) {
      unitRef.fire = Math.max(1, Math.round(unitRef.fire * 1.1));
    }
    if (typeof unitRef.atk === 'number' && Number.isFinite(unitRef.atk)) {
      unitRef.atk = Math.max(1, Math.round(unitRef.atk * 1.1));
    }
    const baseMaxHp = Math.max(1, safeNum(unitRef.maxHp, 50));
    unitRef.maxHp = Math.min(9999, Math.round(baseMaxHp * 1.08));
    unitRef.hp = Math.min(unitRef.maxHp, Math.max(1, safeNum(unitRef.hp, unitRef.maxHp)) + Math.round(unitRef.maxHp * 0.08));
    return true;
  }
  return false;
}

export function summarizeShipsCompact(ships) {
  if (!Array.isArray(ships) || !ships.length) return '';
  const counts = {};
  const code = { CORVETTE: 'CV', CRUISER: 'CR', CARRIER: 'CA', TRANSPORT: 'TR', INTERDICTOR: 'ID' };
  ships.forEach(sh => {
    if (!sh || !sh.type) return;
    const k = code[sh.type] || String(sh.type).slice(0, 2);
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => `${v}${k}`).join(' ');
}

export function summarizeShips(ships) {
  if (!Array.isArray(ships) || !ships.length) return 'None';
  const counts = {};
  ships.forEach(sh => {
    if (!sh || !sh.type) return;
    const n = SHIP_TYPES[sh.type] ? SHIP_TYPES[sh.type].name : sh.type;
    counts[n] = (counts[n] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => v > 1 ? `${v}×${k}` : k).join(', ');
}

export function selectAllUnitsForCurrent() {
  state.selectedUnitIds.clear();
  const G = state.G;
  const selected = state.selected;
  if (!G || !selected) return;
  if (selected.type === 'fleet') {
    const f = G.fleets?.[selected.id];
    if (f && f.owner === 'P' && Array.isArray(f.ships)) {
      f.ships.forEach(sh => { if (sh?.id) state.selectedUnitIds.add(sh.id); });
    }
  } else if (selected.type === 'army') {
    const found = findPlanet(G.activePlanetId);
    const army = found && found.planet.armies?.[selected.id];
    if (army && army.owner === 'P' && Array.isArray(army.regs)) {
      army.regs.forEach(r => { if (r?.id) state.selectedUnitIds.add(r.id); });
    }
  }
}

export function summarizeRegs(regs) {
  if (!Array.isArray(regs) || !regs.length) return 'None';
  const counts = {};
  const short = { INFANTRY: 'Inf', SKIRMISHER: 'Skr', MECH: 'Mech', ARTILLERY: 'Art' };
  regs.forEach(r => {
    if (!r) return;
    const k = short[r.type] || r.name || 'Unit';
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => v > 1 ? `${v}×${k}` : k).join(', ');
}

export function summarizeRegsCompact(regs) {
  if (!Array.isArray(regs) || !regs.length) return '';
  const counts = {};
  const code = { INFANTRY: 'I', SKIRMISHER: 'S', MECH: 'M', ARTILLERY: 'A' };
  regs.forEach(r => {
    if (!r || !r.type) return;
    const k = code[r.type] || String(r.type)[0];
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => `${v}${k}`).join(' ');
}

export function fleetCargoRegs(f) {
  if (!f || !Array.isArray(f.ships)) return [];
  return f.ships.reduce((arr, sh) => arr.concat(Array.isArray(sh?.cargo) ? sh.cargo : []), []);
}

export function ownerBadgeClass(owner) {
  if (owner === 'P') return 'p';
  if (owner === 'E') return 'e';
  if (owner === 'C') return 'c';
  return 'n';
}
