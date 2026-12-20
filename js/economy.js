// ============================================================================
// ECONOMY, FACTION CONFIG, FLEET/ARMY HELPERS & TELEMETRY FORMATTERS
// ============================================================================
import { state } from './state.js';
import { SHIP_TYPES, REG_TYPES, SECTOR_TYPES, FACTIONS, DIFFICULTY } from './data.js';

export function hasDoctrine(id) {
  return Boolean(state.G?.doctrines?.includes(id));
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
  if (!fleet || !fleet.ships) return 0;
  const cap = transportCapacity();
  return fleet.ships.reduce((sum, sh) => {
    if (sh.type !== 'TRANSPORT') return sum;
    return sum + Math.max(0, cap - (sh.cargo ? sh.cargo.length : 0));
  }, 0);
}

export function getRegCost(type) {
  const base = REG_TYPES[type]?.cost || { c: 0, a: 0, m: 0 };
  if (!hasDoctrine('L_RECRUIT')) return base;
  return {
    c: Math.round(base.c * 0.85),
    a: Math.round(base.a * 0.85),
    m: Math.round(base.m * 0.85)
  };
}

export function computeIncome(owner) {
  const G = state.G;
  const inc = { c: 0, a: 0, m: 0 };
  if (!G) return inc;
  G.systems.forEach(sys => {
    sys.planets.forEach(p => {
      if (p.blockaded) return;
      p.sectors.forEach(s => {
        if (s.owner !== owner) return;
        const t = SECTOR_TYPES[s.type];
        if (t) {
          inc.c += t.income.c;
          inc.a += t.income.a;
          inc.m += t.income.m;
        }
      });
    });
  });
  return inc;
}

export function refreshIncome() {
  const G = state.G;
  if (!G) return;
  G.income.P = computeIncome('P');
  if (hasDoctrine('L_ECONOMY')) {
    G.income.P.c = Math.round(G.income.P.c * 1.15);
    G.income.P.a = Math.round(G.income.P.a * 1.15);
  }
  G.income.E = computeIncome('E');
  const diffMult = (DIFFICULTY[G.difficulty || 'NORMAL'] || DIFFICULTY.NORMAL).aiIncomeMult;
  G.income.E.c = Math.round(G.income.E.c * diffMult);
  G.income.E.a = Math.round(G.income.E.a * diffMult);
}

export function applyIncome() {
  const G = state.G;
  if (!G) return;
  refreshIncome();
  ['P', 'E'].forEach(o => {
    G.resources[o].c += G.income[o].c;
    G.resources[o].a += G.income[o].a;
    G.resources[o].m += G.income[o].m;
  });
}

export function canAfford(owner, cost) {
  const G = state.G;
  if (!G || !cost) return false;
  const r = G.resources[owner];
  return r.c >= (cost.c || 0) && r.a >= (cost.a || 0) && r.m >= (cost.m || 0);
}

export function pay(owner, cost) {
  const G = state.G;
  if (!G || !cost) return;
  G.resources[owner].c -= (cost.c || 0);
  G.resources[owner].a -= (cost.a || 0);
  G.resources[owner].m -= (cost.m || 0);
}

export function findPlanet(planetId) {
  const G = state.G;
  if (!G) return null;
  for (const sys of G.systems) {
    const p = sys.planets.find(pl => pl.id === planetId);
    if (p) return { sys, planet: p };
  }
  return null;
}

export function fleetPower(f) {
  return f.ships.reduce((s, sh) => s + sh.fire + Math.floor(sh.hp / 10), 0);
}

export function armyPower(army) {
  return army.regs.reduce((s, r) => s + r.atk + Math.floor(r.hp / 5), 0);
}

export function getFleetsAt(systemId) {
  const G = state.G;
  if (!G) return [];
  return Object.values(G.fleets).filter(f => f.systemId === systemId);
}

export function gravityLockedBy(fleet) {
  if (!fleet) return null;
  const hostiles = getFleetsAt(fleet.systemId).filter(f => f.owner !== fleet.owner);
  for (const hf of hostiles) {
    const interdictor = hf.ships.find(sh => sh.type === 'INTERDICTOR' && sh.hp > 0);
    if (interdictor) return interdictor.name || hf.name;
  }
  return null;
}

export function updateSystemOwner(sys) {
  const planets = sys.planets;
  const owners = new Set(planets.map(p => p.orbital));
  if (owners.size === 1) sys.owner = [...owners][0];
  else sys.owner = 'C';
}

export function refreshSystemIntel() {
  const G = state.G;
  if (!G) return;
  G.systems.forEach(sys => {
    const hasPlayerFleet = getFleetsAt(sys.id).some(f => f.owner === 'P');
    const hasPlayerSector = sys.planets.some(p => p.sectors.some(s => s.owner === 'P'));
    if (sys.owner === 'P' || hasPlayerFleet || hasPlayerSector) {
      sys.intel = 'VISIBLE';
      sys.lastSeenTurn = G.turn;
    }
  });
}

export function performCycleRefit() {
  const G = state.G;
  if (!G) return;
  G.systems.forEach(sys => {
    const hasFriendlyPort = sys.planets.some(p => !p.blockaded && p.sectors.some(s => s.type === 'SPACEPORT' && s.owner === 'P'));
    if (hasFriendlyPort && !getFleetsAt(sys.id).some(f => f.owner === 'E')) {
      getFleetsAt(sys.id).filter(f => f.owner === 'P').forEach(f => {
        f.ships.forEach(sh => {
          sh.shields = sh.maxShields;
          sh.hp = Math.min(sh.maxHp, sh.hp + Math.ceil(sh.maxHp * 0.1));
        });
      });
    }
  });
}

export function fleetRepairCost(fleet) {
  if (!fleet || !fleet.ships) return null;
  let missingHp = 0;
  let missingShd = 0;
  fleet.ships.forEach(sh => {
    missingHp += Math.max(0, sh.maxHp - sh.hp);
    missingShd += Math.max(0, sh.maxShields - sh.shields);
  });
  if (missingHp === 0 && missingShd === 0) return null;
  return {
    c: Math.max(5, Math.ceil((missingHp + missingShd * 0.5) * 0.25)),
    a: Math.max(5, Math.ceil(missingHp * 0.35)),
    m: 0
  };
}

export function armyRepairCost(army) {
  if (!army || !army.regs) return null;
  let missingHp = 0;
  army.regs.forEach(r => { missingHp += Math.max(0, r.maxHp - r.hp); });
  if (missingHp === 0) return null;
  return {
    c: Math.max(5, Math.ceil(missingHp * 0.15)),
    a: 0,
    m: Math.max(5, Math.ceil(missingHp * 0.2))
  };
}

export function applyVeterancyPromotion(unitRef) {
  if (!unitRef) return false;
  unitRef.battles = (unitRef.battles || 0) + 1;
  const curRank = unitRef.vetRank || 0;
  const targetRank = (unitRef.kills >= 3 || unitRef.battles >= 3) ? 2 : (unitRef.kills >= 1 || unitRef.battles >= 1) ? 1 : 0;
  if (targetRank > curRank) {
    unitRef.vetRank = targetRank;
    if (typeof unitRef.fire === 'number') unitRef.fire = Math.round(unitRef.fire * 1.1);
    if (typeof unitRef.atk === 'number') unitRef.atk = Math.round(unitRef.atk * 1.1);
    unitRef.maxHp = Math.round(unitRef.maxHp * 1.08);
    unitRef.hp = Math.min(unitRef.maxHp, unitRef.hp + Math.round(unitRef.maxHp * 0.08));
    return true;
  }
  return false;
}

export function summarizeShipsCompact(ships) {
  if (!ships || !ships.length) return '';
  const counts = {};
  const code = { CORVETTE: 'CV', CRUISER: 'CR', CARRIER: 'CA', TRANSPORT: 'TR', INTERDICTOR: 'ID' };
  ships.forEach(sh => {
    const k = code[sh.type] || sh.type.slice(0, 2);
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => `${v}${k}`).join(' ');
}

export function summarizeShips(ships) {
  if (!ships || !ships.length) return 'None';
  const counts = {};
  ships.forEach(sh => {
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
    const f = G.fleets[selected.id];
    if (f && f.owner === 'P') f.ships.forEach(sh => state.selectedUnitIds.add(sh.id));
  } else if (selected.type === 'army') {
    const found = findPlanet(G.activePlanetId);
    const army = found && found.planet.armies[selected.id];
    if (army && army.owner === 'P') army.regs.forEach(r => state.selectedUnitIds.add(r.id));
  }
}

export function summarizeRegs(regs) {
  if (!regs || !regs.length) return 'None';
  const counts = {};
  const short = { INFANTRY: 'Inf', SKIRMISHER: 'Skr', MECH: 'Mech', ARTILLERY: 'Art' };
  regs.forEach(r => {
    const k = short[r.type] || r.name;
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => v > 1 ? `${v}×${k}` : k).join(', ');
}

export function summarizeRegsCompact(regs) {
  if (!regs || !regs.length) return '';
  const counts = {};
  const code = { INFANTRY: 'I', SKIRMISHER: 'S', MECH: 'M', ARTILLERY: 'A' };
  regs.forEach(r => {
    const k = code[r.type] || r.type[0];
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts).map(([k, v]) => `${v}${k}`).join(' ');
}

export function fleetCargoRegs(f) {
  return f.ships.reduce((arr, sh) => arr.concat(sh.cargo || []), []);
}

export function ownerBadgeClass(owner) {
  if (owner === 'P') return 'p';
  if (owner === 'E') return 'e';
  if (owner === 'C') return 'c';
  return 'n';
}
