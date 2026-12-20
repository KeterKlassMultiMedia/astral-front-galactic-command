// ============================================================================
// STRATEGIC CAMPAIGN LAYER, ACTIONS, AI TURN & HARDENED SAVE/LOAD
// ============================================================================
import {
  APP_STORAGE_NAMESPACE, SAVE_SCHEMA_VERSION, STORAGE_KEYS, LEGACY_SAVE_KEYS,
  state, irand, pick, uid, log, showCycleToast,
  safeNum, clamp, clampInt, clampResource,
  safeJsonParse, safeStorageGet, safeStorageSet, safeStorageRemove
} from './state.js';
import {
  SHIP_TYPES, REG_TYPES, SECTOR_TYPES, BUILDING_TYPES, FACTIONS, DOCTRINES,
  DIFFICULTY, PLANET_THEMES, ADMIRAL_POOL, MARSHAL_POOL
} from './data.js';
import { sfx } from './audio.js';
import {
  hasDoctrine, playerFactionCfg, enemyFactionCfg, transportCapacity,
  getRegCost, refreshIncome, applyIncome, canAfford, pay, findPlanet,
  fleetPower, armyPower, gravityLockedBy, getFleetsAt, updateSystemOwner,
  summarizeShips, selectAllUnitsForCurrent, summarizeRegs,
  refreshSystemIntel, performCycleRefit, fleetRepairCost, armyRepairCost,
  transportFreeSlots
} from './economy.js';

let uiHooks = {
  render: () => {},
  startNavalCombat: () => {},
  startGroundCombat: () => {},
  onViewChange: () => {},
  onTurnChange: () => {}
};

export function registerStrategyHooks(hooks = {}) {
  uiHooks = { ...uiHooks, ...hooks };
}

export const SAVE_KEY = STORAGE_KEYS.CAMPAIGN;

const VALID_OWNERS = new Set(['P', 'E', 'C', 'N']);
const VALID_SECTOR_OWNERS = new Set(['P', 'E', 'N']);
const VALID_INTEL = new Set(['VISIBLE', 'SURVEYED', 'UNKNOWN']);
const VALID_DOCTRINE_IDS = new Set([
  ...DOCTRINES.NAVAL.map(d => d.id),
  ...DOCTRINES.GROUND.map(d => d.id),
  ...DOCTRINES.LOGISTICS.map(d => d.id)
]);

let storageWarned = false;

function warnStorageOnce(reason) {
  if (storageWarned) return;
  storageWarned = true;
  if (reason === 'QUOTA_EXCEEDED') {
    log('Storage quota full: campaign continues in memory without autosave.');
  } else {
    log('Local storage unavailable: campaign continues in memory only.');
  }
}

// ============================================================================
// GENERATORS
// ============================================================================
export function makeShip(type, owner) {
  const G = state.G;
  const safeType = SHIP_TYPES[type] ? type : 'CORVETTE';
  const t = SHIP_TYPES[safeType];
  const isP = owner === 'P';
  const cfg = isP ? playerFactionCfg() : FACTIONS[G?.faction === 'IRON_HEGEMONY' ? 'SOLAR_VANGUARD' : 'IRON_HEGEMONY'];
  const prefix = isP ? cfg.shipPrefix : (G?.faction === 'IRON_HEGEMONY' ? 'SNS ' : 'IHS ');
  const hp = Math.max(1, Math.round(t.hp * cfg.hullMult));
  const shdMult = cfg.shieldMult * (isP && hasDoctrine('N_SHIELDS') ? 1.20 : 1.0);
  const shields = Math.max(0, Math.round(t.shields * shdMult));
  return {
    id: uid('ship'),
    type: safeType,
    name: prefix + t.name,
    hp, maxHp: hp,
    shields, maxShields: shields,
    fire: t.fire,
    kills: 0,
    battles: 0,
    vetRank: 0,
    cargo: []
  };
}

export function makeRegiment(type, owner) {
  const G = state.G;
  const safeType = REG_TYPES[type] ? type : 'INFANTRY';
  const t = REG_TYPES[safeType];
  const isP = owner === 'P';
  const cfg = isP ? playerFactionCfg() : FACTIONS[G?.faction === 'IRON_HEGEMONY' ? 'SOLAR_VANGUARD' : 'IRON_HEGEMONY'];
  const hullBonus = (safeType === 'MECH' ? cfg.hullMult : 1.0) * (isP && hasDoctrine('G_ARMOR') ? 1.20 : 1.0);
  const hp = Math.max(1, Math.round(t.hp * hullBonus));
  const def = t.def + (isP && hasDoctrine('G_ARMOR') ? 3 : 0);
  return {
    id: uid('reg'),
    type: safeType,
    name: t.name,
    owner: owner === 'P' ? 'P' : 'E',
    hp, maxHp: hp,
    atk: t.atk, def, range: t.range,
    kills: 0,
    battles: 0,
    vetRank: 0
  };
}

export function makeFleet(owner, systemId, ships) {
  const cfg = owner === 'P' ? playerFactionCfg() : enemyFactionCfg();
  return {
    id: uid('fleet'),
    name: cfg.fleetName,
    owner: owner === 'P' ? 'P' : 'E',
    systemId,
    ships: Array.isArray(ships) ? ships.filter(Boolean) : [],
    moved: false,
    acted: false
  };
}

export function makePlanet(id, name, owner) {
  const biome = (PLANET_THEMES[id] && PLANET_THEMES[id].biome) || 'BARREN';
  let sectors = [], links = {};

  if (biome === 'BARREN' || biome === 'ICE') {
    sectors = [
      { id: id + '-land', name: name + ' Dropzone', type: 'LANDING',   owner, x: 28, y: 52, fort: 1, armyId: null },
      { id: id + '-port', name: name + ' Starport', type: 'SPACEPORT', owner, x: 48, y: 28, fort: 2, armyId: null },
      { id: id + '-hive', name: name + ' Forge',    type: 'HIVE',      owner, x: 50, y: 72, fort: 1, armyId: null },
      { id: id + '-cap',  name: name + ' Citadel',  type: 'CAPITAL',   owner, x: 74, y: 48, fort: 3, armyId: null }
    ];
    links = {
      [id + '-land']: [id + '-port', id + '-hive'],
      [id + '-port']: [id + '-land', id + '-hive', id + '-cap'],
      [id + '-hive']: [id + '-land', id + '-port', id + '-cap'],
      [id + '-cap']:  [id + '-port', id + '-hive']
    };
  } else if (biome === 'DESERT' || biome === 'JUNGLE' || biome === 'DARK') {
    sectors = [
      { id: id + '-land', name: name + ' Dropzone', type: 'LANDING',   owner, x: 24, y: 50, fort: 1, armyId: null },
      { id: id + '-port', name: name + ' Starport', type: 'SPACEPORT', owner, x: 42, y: 28, fort: 2, armyId: null },
      { id: id + '-sh',   name: name + ' Dome',     type: 'SHIELD',    owner, x: 44, y: 72, fort: 2, armyId: null },
      { id: id + '-hive', name: name + ' Forge',    type: 'HIVE',      owner, x: 64, y: 62, fort: 1, armyId: null },
      { id: id + '-cap',  name: name + ' Citadel',  type: 'CAPITAL',   owner, x: 76, y: 36, fort: 3, armyId: null }
    ];
    links = {
      [id + '-land']: [id + '-port', id + '-sh'],
      [id + '-port']: [id + '-land', id + '-sh', id + '-cap'],
      [id + '-sh']:   [id + '-land', id + '-port', id + '-hive'],
      [id + '-hive']: [id + '-sh', id + '-cap'],
      [id + '-cap']:  [id + '-port', id + '-hive']
    };
  } else if (biome === 'URBAN') {
    sectors = [
      { id: id + '-land', name: name + ' Dropzone', type: 'LANDING',   owner, x: 20, y: 52, fort: 2, armyId: null },
      { id: id + '-port', name: name + ' Starport', type: 'SPACEPORT', owner, x: 36, y: 28, fort: 3, armyId: null },
      { id: id + '-sh',   name: name + ' Dome',     type: 'SHIELD',    owner, x: 38, y: 74, fort: 3, armyId: null },
      { id: id + '-bat',  name: name + ' Battery',  type: 'BATTERY',   owner, x: 55, y: 36, fort: 4, armyId: null },
      { id: id + '-bat2', name: name + ' Bastion',  type: 'BATTERY',   owner, x: 56, y: 66, fort: 4, armyId: null },
      { id: id + '-hive', name: name + ' Forge',    type: 'HIVE',      owner, x: 70, y: 50, fort: 3, armyId: null },
      { id: id + '-cap',  name: name + ' Citadel',  type: 'CAPITAL',   owner, x: 82, y: 48, fort: 5, armyId: null }
    ];
    links = {
      [id + '-land']: [id + '-port', id + '-sh'],
      [id + '-port']: [id + '-land', id + '-bat'],
      [id + '-sh']:   [id + '-land', id + '-bat2'],
      [id + '-bat']:  [id + '-port', id + '-bat2', id + '-hive'],
      [id + '-bat2']: [id + '-sh', id + '-bat', id + '-hive'],
      [id + '-hive']: [id + '-bat', id + '-bat2', id + '-cap'],
      [id + '-cap']:  [id + '-hive']
    };
  } else {
    sectors = [
      { id: id + '-land', name: name + ' Dropzone', type: 'LANDING',   owner, x: 24, y: 54, fort: 1, armyId: null },
      { id: id + '-port', name: name + ' Starport', type: 'SPACEPORT', owner, x: 40, y: 30, fort: 2, armyId: null },
      { id: id + '-bat',  name: name + ' Battery',  type: 'BATTERY',   owner, x: 60, y: 26, fort: 2, armyId: null },
      { id: id + '-sh',   name: name + ' Dome',     type: 'SHIELD',    owner, x: 48, y: 70, fort: 2, armyId: null },
      { id: id + '-hive', name: name + ' Forge',    type: 'HIVE',      owner, x: 70, y: 60, fort: 1, armyId: null },
      { id: id + '-cap',  name: name + ' Citadel',  type: 'CAPITAL',   owner, x: 78, y: 40, fort: 3, armyId: null }
    ];
    links = {
      [id + '-land']: [id + '-port', id + '-sh'],
      [id + '-port']: [id + '-land', id + '-bat', id + '-sh'],
      [id + '-bat']:  [id + '-port', id + '-hive', id + '-cap'],
      [id + '-sh']:   [id + '-land', id + '-port', id + '-hive'],
      [id + '-hive']: [id + '-sh', id + '-bat', id + '-cap'],
      [id + '-cap']:  [id + '-bat', id + '-hive']
    };
  }
  sectors.forEach(s => { s.links = links[s.id] || []; });

  const armies = {};
  const garrison = {
    id: uid('army'),
    name: name + ' Garrison',
    owner,
    sectorId: id + '-cap',
    moved: false,
    regs: [
      makeRegiment('INFANTRY', owner),
      makeRegiment('INFANTRY', owner),
      makeRegiment('SKIRMISHER', owner),
      makeRegiment('ARTILLERY', owner)
    ]
  };
  armies[garrison.id] = garrison;
  sectors.find(s => s.id === id + '-cap').armyId = garrison.id;

  return {
    id, name,
    orbital: owner,
    blockaded: false,
    bombardment: 0,
    sectors,
    armies,
    turn: 1
  };
}

export function makeSystem(id, name, x, y, owner) {
  const planet = makePlanet(id + '-p', name + ' Prime', owner);
  return {
    id, name, x, y,
    owner,
    intel: owner === 'P' ? 'VISIBLE' : (Math.random() < 0.4 ? 'SURVEYED' : 'UNKNOWN'),
    lanes: [],
    planets: [planet],
    lastEnemyPower: null,
    lastSeenTurn: owner === 'P' ? 1 : null
  };
}

export function createCampaign(quick = false, faction = 'SOLAR_VANGUARD') {
  const safeFaction = FACTIONS[faction] ? faction : 'SOLAR_VANGUARD';
  const isHeg = safeFaction === 'IRON_HEGEMONY';
  const wOwn = isHeg ? 'E' : 'P';
  const eOwn = isHeg ? 'P' : 'E';
  state.enemyTurnPaused = false;
  state.turnInProgress = false;
  state.lastCompletedTurn = 0;
  state.G = { faction: safeFaction, doctrines: [] };

  const systems = [
    makeSystem('s0', 'Helios',   18, 48, wOwn),
    makeSystem('s1', 'Aurelia',  32, 28, wOwn),
    makeSystem('s2', 'Kestrel',  48, 18, 'N'),
    makeSystem('s3', 'Ferrum',   68, 32, eOwn),
    makeSystem('s4', 'Veridia',  55, 52, 'N'),
    makeSystem('s5', 'Obsidian', 78, 58, eOwn),
    makeSystem('s6', 'Nyx',      40, 72, 'N'),
    makeSystem('s7', 'Vulkite',  22, 78, 'N'),
    makeSystem('s8', 'Citadel',  88, 40, eOwn),
    makeSystem('s9', 'Outpost',  12, 30, wOwn)
  ];

  const lanePairs = [
    ['s0', 's1'], ['s0', 's9'], ['s0', 's4'], ['s1', 's2'], ['s1', 's4'],
    ['s2', 's3'], ['s2', 's4'], ['s3', 's5'], ['s3', 's8'], ['s4', 's5'],
    ['s4', 's6'], ['s5', 's8'], ['s6', 's7'], ['s6', 's5'], ['s7', 's0']
  ];
  lanePairs.forEach(([a, b]) => {
    const A = systems.find(s => s.id === a), B = systems.find(s => s.id === b);
    if (A && B) { A.lanes.push(b); B.lanes.push(a); }
  });

  if (quick) {
    systems.forEach(s => { if (s.intel === 'UNKNOWN') s.intel = 'SURVEYED'; });
  }

  const pHome = isHeg ? 's8' : 's0';
  const pSec  = isHeg ? 's3' : 's1';
  const eHome = isHeg ? 's0' : 's8';
  const eSec  = isHeg ? 's1' : 's3';

  const fleets = {};
  const pf1 = makeFleet('P', pHome, [
    makeShip('CRUISER', 'P'), makeShip('CORVETTE', 'P'), makeShip('TRANSPORT', 'P')
  ]);
  pf1.name = isHeg ? 'Iron Armada' : 'Solar Squadron';
  pf1.commander = { ...ADMIRAL_POOL[0] };
  pf1.ships[2].cargo = [makeRegiment('INFANTRY', 'P'), makeRegiment('MECH', 'P')];
  fleets[pf1.id] = pf1;

  const pf2 = makeFleet('P', pSec, quick
    ? [makeShip('CRUISER', 'P'), makeShip('CORVETTE', 'P'), makeShip('CORVETTE', 'P')]
    : [makeShip('CORVETTE', 'P'), makeShip('CORVETTE', 'P')]
  );
  fleets[pf2.id] = pf2;

  const ef1 = makeFleet('E', quick ? 's4' : eSec, [
    makeShip('CRUISER', 'E'), makeShip('CORVETTE', 'E')
  ]);
  fleets[ef1.id] = ef1;

  const ef2 = makeFleet('E', eHome, [
    makeShip('CARRIER', 'E'), makeShip('CRUISER', 'E'), makeShip('TRANSPORT', 'E')
  ]);
  ef2.ships[2].cargo = [makeRegiment('INFANTRY', 'E'), makeRegiment('INFANTRY', 'E')];
  fleets[ef2.id] = ef2;

  const homeSys = systems.find(s => s.id === pHome);
  const homePlanet = homeSys.planets[0];
  homePlanet.sectors.forEach(s => { s.owner = 'P'; });
  homePlanet.orbital = 'P';
  updateSystemOwner(homeSys);

  const enemyHomeSys = systems.find(s => s.id === eHome);
  const enemyHomePlanet = enemyHomeSys.planets[0];
  enemyHomePlanet.sectors.forEach(s => { s.owner = 'E'; });
  enemyHomePlanet.orbital = 'E';
  updateSystemOwner(enemyHomeSys);

  const exp = {
    id: uid('army'),
    name: isHeg ? 'Hegemony Legion' : 'Vanguard Expedition',
    commander: { ...MARSHAL_POOL[0] },
    owner: 'P',
    sectorId: homePlanet.sectors.find(s => s.type === 'SPACEPORT').id,
    moved: false,
    regs: [
      makeRegiment('INFANTRY', 'P'),
      makeRegiment('INFANTRY', 'P'),
      makeRegiment('SKIRMISHER', 'P'),
      makeRegiment('MECH', 'P'),
      makeRegiment('ARTILLERY', 'P')
    ]
  };
  homePlanet.armies[exp.id] = exp;
  homePlanet.sectors.find(s => s.type === 'SPACEPORT').armyId = exp.id;
  homePlanet.orbital = 'P';

  return {
    turn: 1,
    faction: safeFaction,
    difficulty: DIFFICULTY[state.chosenDifficulty] ? state.chosenDifficulty : 'NORMAL',
    doctrines: [],
    stats: { battlesWon: 0, shipsSunk: 0, sectorsCaptured: 0, doctrinesUnlocked: 0 },
    resources: quick
      ? { P: { c: 280, a: 200, m: 140 }, E: { c: 240, a: 180, m: 120 } }
      : { P: { c: 140, a: 90,  m: 70  }, E: { c: 160, a: 110, m: 80  } },
    income: { P: { c: 0, a: 0, m: 0 }, E: { c: 0, a: 0, m: 0 } },
    systems,
    fleets,
    activePlanetId: homePlanet.id,
    selectedSystemId: homeSys.id
  };
}

// ============================================================================
// STATE INVARIANT SANITIZER, SCHEMA MIGRATION & SAVE/LOAD VALIDATION
// ============================================================================
function sanitizeRegiment(raw, fallbackOwner = 'P') {
  if (!raw || typeof raw !== 'object') return null;
  const type = REG_TYPES[raw.type] ? raw.type : 'INFANTRY';
  const base = REG_TYPES[type];
  const owner = raw.owner === 'E' ? 'E' : raw.owner === 'P' ? 'P' : fallbackOwner;
  const maxHp = clampInt(raw.maxHp, 10, 9999, base.hp);
  const hp = clampInt(raw.hp, 1, maxHp, maxHp);
  return {
    id: typeof raw.id === 'string' && raw.id.length ? raw.id : uid('reg'),
    type,
    name: typeof raw.name === 'string' && raw.name.length ? raw.name.slice(0, 48) : base.name,
    owner,
    hp,
    maxHp,
    atk: clampInt(raw.atk, 1, 999, base.atk),
    def: clampInt(raw.def, 0, 200, base.def),
    range: clampInt(raw.range, 1, 10, base.range),
    kills: clampInt(raw.kills, 0, 9999, 0),
    battles: clampInt(raw.battles, 0, 9999, 0),
    vetRank: clampInt(raw.vetRank, 0, 2, 0)
  };
}

function sanitizeShip(raw, fallbackOwner = 'P') {
  if (!raw || typeof raw !== 'object') return null;
  const type = SHIP_TYPES[raw.type] ? raw.type : 'CORVETTE';
  const base = SHIP_TYPES[type];
  const maxHp = clampInt(raw.maxHp, 10, 9999, base.hp);
  const hp = clampInt(raw.hp, 1, maxHp, maxHp);
  const maxShields = clampInt(raw.maxShields, 0, 9999, base.shields);
  const shields = clampInt(raw.shields, 0, maxShields, maxShields);
  const cargoCap = (SHIP_TYPES.TRANSPORT.cargo || 4) + 2;
  const cargo = Array.isArray(raw.cargo)
    ? raw.cargo.map(r => sanitizeRegiment(r, fallbackOwner)).filter(Boolean).slice(0, cargoCap)
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id.length ? raw.id : uid('ship'),
    type,
    name: typeof raw.name === 'string' && raw.name.length ? raw.name.slice(0, 48) : base.name,
    hp,
    maxHp,
    shields,
    maxShields,
    fire: clampInt(raw.fire, 1, 999, base.fire),
    kills: clampInt(raw.kills, 0, 9999, 0),
    battles: clampInt(raw.battles, 0, 9999, 0),
    vetRank: clampInt(raw.vetRank, 0, 2, 0),
    cargo
  };
}

function sanitizeCommander(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.length) return undefined;
  return {
    name: raw.name.slice(0, 48),
    aura: typeof raw.aura === 'string' ? raw.aura.slice(0, 64) : 'Command Bonus',
    fireRateMult: clamp(safeNum(raw.fireRateMult, 1), 0.5, 2.5),
    speedMult: clamp(safeNum(raw.speedMult, 1), 0.5, 2.5),
    rangeMult: clamp(safeNum(raw.rangeMult, 1), 0.5, 2.5)
  };
}

export function pruneEmptyForces(G = state.G) {
  if (!G || typeof G !== 'object') return;
  const validSysIds = new Set(Array.isArray(G.systems) ? G.systems.map(s => s?.id).filter(Boolean) : []);
  if (G.fleets && typeof G.fleets === 'object') {
    for (const [id, f] of Object.entries(G.fleets)) {
      if (!f || !Array.isArray(f.ships) || f.ships.length === 0 || (validSysIds.size && !validSysIds.has(f.systemId))) {
        delete G.fleets[id];
      }
    }
  }
  if (Array.isArray(G.systems)) {
    for (const sys of G.systems) {
      if (!sys || !Array.isArray(sys.planets)) continue;
      for (const p of sys.planets) {
        if (!p || !Array.isArray(p.sectors)) continue;
        if (!p.armies || typeof p.armies !== 'object') p.armies = {};
        for (const [aid, a] of Object.entries(p.armies)) {
          if (!a || !Array.isArray(a.regs) || a.regs.length === 0) {
            delete p.armies[aid];
          }
        }
        const claimed = new Set();
        for (const sec of p.sectors) {
          if (!sec) continue;
          if (sec.armyId) {
            const army = p.armies[sec.armyId];
            if (!army || claimed.has(sec.armyId)) {
              sec.armyId = null;
            } else {
              army.sectorId = sec.id;
              claimed.add(sec.armyId);
            }
          }
        }
        for (const [aid, a] of Object.entries(p.armies)) {
          if (!claimed.has(aid)) {
            const targetSec = p.sectors.find(s => s.id === a.sectorId && !s.armyId);
            if (targetSec) {
              targetSec.armyId = aid;
              claimed.add(aid);
            } else {
              delete p.armies[aid];
            }
          }
        }
      }
    }
  }
}

export function sanitizeCampaignState(rawG) {
  if (!rawG || typeof rawG !== 'object' || !Array.isArray(rawG.systems) || rawG.systems.length === 0) {
    return null;
  }

  const faction = FACTIONS[rawG.faction] ? rawG.faction : 'SOLAR_VANGUARD';
  const difficulty = DIFFICULTY[rawG.difficulty] ? rawG.difficulty : 'NORMAL';
  const turn = clampInt(rawG.turn, 1, 99999, 1);

  const doctrines = Array.isArray(rawG.doctrines)
    ? [...new Set(rawG.doctrines.filter(id => typeof id === 'string' && VALID_DOCTRINE_IDS.has(id)))]
    : [];

  const rawStats = rawG.stats && typeof rawG.stats === 'object' ? rawG.stats : {};
  const stats = {
    battlesWon: clampInt(rawStats.battlesWon, 0, 999999, 0),
    shipsSunk: clampInt(rawStats.shipsSunk, 0, 999999, 0),
    sectorsCaptured: clampInt(rawStats.sectorsCaptured, 0, 999999, 0),
    doctrinesUnlocked: clampInt(rawStats.doctrinesUnlocked, 0, 999999, doctrines.length)
  };

  const sanitizeRes = (bucket, fallback) => ({
    c: clampResource(bucket?.c ?? fallback.c),
    a: clampResource(bucket?.a ?? fallback.a),
    m: clampResource(bucket?.m ?? fallback.m)
  });

  const resources = {
    P: sanitizeRes(rawG.resources?.P, { c: 140, a: 90, m: 70 }),
    E: sanitizeRes(rawG.resources?.E, { c: 160, a: 110, m: 80 })
  };

  const income = {
    P: sanitizeRes(rawG.income?.P, { c: 0, a: 0, m: 0 }),
    E: sanitizeRes(rawG.income?.E, { c: 0, a: 0, m: 0 })
  };

  const systems = [];
  const seenSysIds = new Set();
  const allPlanetIds = new Set();

  for (const rawSys of rawG.systems) {
    if (!rawSys || typeof rawSys !== 'object' || typeof rawSys.id !== 'string' || !rawSys.id.length) continue;
    if (seenSysIds.has(rawSys.id)) continue;
    if (!Array.isArray(rawSys.planets) || rawSys.planets.length === 0) continue;

    const planets = [];
    for (const rawP of rawSys.planets) {
      if (!rawP || typeof rawP !== 'object' || typeof rawP.id !== 'string' || !rawP.id.length) continue;
      if (!Array.isArray(rawP.sectors) || rawP.sectors.length === 0) continue;

      const sectors = [];
      const secIdSet = new Set();
      for (const rawS of rawP.sectors) {
        if (!rawS || typeof rawS !== 'object' || typeof rawS.id !== 'string' || !rawS.id.length) continue;
        if (secIdSet.has(rawS.id)) continue;
        secIdSet.add(rawS.id);
        sectors.push({
          id: rawS.id,
          name: typeof rawS.name === 'string' && rawS.name.length ? rawS.name.slice(0, 48) : rawS.id,
          type: SECTOR_TYPES[rawS.type] ? rawS.type : 'LANDING',
          owner: VALID_SECTOR_OWNERS.has(rawS.owner) ? rawS.owner : 'N',
          x: clamp(safeNum(rawS.x, 50), 5, 95),
          y: clamp(safeNum(rawS.y, 50), 5, 95),
          fort: clampInt(rawS.fort, 0, 5, 1),
          armyId: typeof rawS.armyId === 'string' ? rawS.armyId : null,
          links: Array.isArray(rawS.links) ? rawS.links.filter(l => typeof l === 'string') : []
        });
      }
      if (!sectors.length) continue;
      sectors.forEach(s => {
        s.links = [...new Set(s.links.filter(lid => lid !== s.id && secIdSet.has(lid)))];
      });

      const armies = {};
      if (rawP.armies && typeof rawP.armies === 'object') {
        for (const [aid, rawA] of Object.entries(rawP.armies)) {
          if (!rawA || typeof rawA !== 'object') continue;
          const aOwner = rawA.owner === 'E' ? 'E' : 'P';
          const regs = Array.isArray(rawA.regs)
            ? rawA.regs.map(r => sanitizeRegiment(r, aOwner)).filter(Boolean).slice(0, 6)
            : [];
          if (!regs.length) continue;
          const id = typeof rawA.id === 'string' && rawA.id.length ? rawA.id : aid;
          const commander = sanitizeCommander(rawA.commander);
          armies[id] = {
            id,
            name: typeof rawA.name === 'string' && rawA.name.length ? rawA.name.slice(0, 48) : 'Garrison',
            owner: aOwner,
            sectorId: typeof rawA.sectorId === 'string' && secIdSet.has(rawA.sectorId) ? rawA.sectorId : null,
            moved: Boolean(rawA.moved),
            regs,
            ...(commander ? { commander } : {})
          };
        }
      }

      const owners = new Set(sectors.map(s => s.owner));
      const orbital = owners.size === 1 ? [...owners][0] : 'C';
      const planet = {
        id: rawP.id,
        name: typeof rawP.name === 'string' && rawP.name.length ? rawP.name.slice(0, 48) : rawP.id,
        orbital,
        blockaded: Boolean(rawP.blockaded),
        bombardment: clampInt(rawP.bombardment, 0, 20, 0),
        bombardmentFresh: Boolean(rawP.bombardmentFresh),
        sectors,
        armies,
        turn: clampInt(rawP.turn, 1, 99999, turn)
      };
      planets.push(planet);
      allPlanetIds.add(planet.id);
    }

    if (!planets.length) continue;
    seenSysIds.add(rawSys.id);
    const sys = {
      id: rawSys.id,
      name: typeof rawSys.name === 'string' && rawSys.name.length ? rawSys.name.slice(0, 40) : rawSys.id,
      x: clamp(safeNum(rawSys.x, 50), 4, 96),
      y: clamp(safeNum(rawSys.y, 50), 4, 96),
      owner: VALID_OWNERS.has(rawSys.owner) ? rawSys.owner : 'N',
      intel: VALID_INTEL.has(rawSys.intel) ? rawSys.intel : 'UNKNOWN',
      lanes: Array.isArray(rawSys.lanes) ? rawSys.lanes.filter(l => typeof l === 'string') : [],
      planets,
      lastEnemyPower: rawSys.lastEnemyPower == null ? null : clampInt(rawSys.lastEnemyPower, 0, 999999, 0),
      lastSeenTurn: rawSys.lastSeenTurn == null ? null : clampInt(rawSys.lastSeenTurn, 1, 99999, 1)
    };
    updateSystemOwner(sys);
    systems.push(sys);
  }

  if (!systems.length || !allPlanetIds.size) return null;

  // Enforce symmetric, valid hyperspace lanes with no self-loops or dangling IDs
  const sysById = new Map(systems.map(s => [s.id, s]));
  for (const sys of systems) {
    sys.lanes = [...new Set(sys.lanes.filter(tid => tid !== sys.id && sysById.has(tid)))];
  }
  for (const sys of systems) {
    for (const tid of sys.lanes) {
      const peer = sysById.get(tid);
      if (peer && !peer.lanes.includes(sys.id)) peer.lanes.push(sys.id);
    }
  }

  const fleets = {};
  if (rawG.fleets && typeof rawG.fleets === 'object') {
    for (const [fid, rawF] of Object.entries(rawG.fleets)) {
      if (!rawF || typeof rawF !== 'object') continue;
      if (typeof rawF.systemId !== 'string' || !sysById.has(rawF.systemId)) continue;
      const fOwner = rawF.owner === 'E' ? 'E' : 'P';
      const ships = Array.isArray(rawF.ships)
        ? rawF.ships.map(sh => sanitizeShip(sh, fOwner)).filter(Boolean)
        : [];
      if (!ships.length) continue;
      const id = typeof rawF.id === 'string' && rawF.id.length ? rawF.id : fid;
      const commander = sanitizeCommander(rawF.commander);
      fleets[id] = {
        id,
        name: typeof rawF.name === 'string' && rawF.name.length ? rawF.name.slice(0, 48) : (fOwner === 'P' ? 'Task Force' : 'Hostile Fleet'),
        owner: fOwner,
        systemId: rawF.systemId,
        ships,
        moved: Boolean(rawF.moved),
        acted: Boolean(rawF.acted),
        ...(commander ? { commander } : {})
      };
    }
  }

  const selectedSystemId = sysById.has(rawG.selectedSystemId) ? rawG.selectedSystemId : systems[0].id;
  const firstPlanetId = sysById.get(selectedSystemId).planets[0].id;
  const activePlanetId = allPlanetIds.has(rawG.activePlanetId) ? rawG.activePlanetId : firstPlanetId;

  const cleanG = {
    turn,
    faction,
    difficulty,
    doctrines,
    stats,
    resources,
    income,
    systems,
    fleets,
    activePlanetId,
    selectedSystemId
  };

  pruneEmptyForces(cleanG);
  return cleanG;
}

export function validateAndMigrateSave(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, migrated: false, campaign: null, reason: 'INVALID_SHAPE' };
  }

  // Reject payloads explicitly stamped with another application's namespace
  if (typeof parsed.namespace === 'string' && parsed.namespace !== APP_STORAGE_NAMESPACE) {
    return { ok: false, migrated: false, campaign: null, reason: 'NAMESPACE_MISMATCH' };
  }

  let rawCampaign = null;
  let migrated = false;

  if (parsed.namespace === APP_STORAGE_NAMESPACE && parsed.campaign && typeof parsed.campaign === 'object') {
    const version = clampInt(parsed.schemaVersion, 0, 999, 0);
    if (version > SAVE_SCHEMA_VERSION) {
      return { ok: false, migrated: false, campaign: null, reason: 'UNSUPPORTED_FUTURE_VERSION' };
    }
    rawCampaign = parsed.campaign;
    migrated = version < SAVE_SCHEMA_VERSION;
  } else if (Array.isArray(parsed.systems)) {
    // Legacy v1/v2 save format stored raw campaign object directly
    rawCampaign = parsed;
    migrated = true;
  } else {
    return { ok: false, migrated: false, campaign: null, reason: 'UNRECOGNIZED_SCHEMA' };
  }

  const sanitized = sanitizeCampaignState(rawCampaign);
  if (!sanitized) {
    return { ok: false, migrated, campaign: null, reason: 'CORRUPT_CAMPAIGN_DATA' };
  }
  return { ok: true, migrated, campaign: sanitized, reason: null };
}

// ============================================================================
// DOCTRINES, REPAIRS & COMMANDERS
// ============================================================================
export function unlockDoctrine(id) {
  const G = state.G;
  if (!G || state.combat || hasDoctrine(id)) return;
  const all = [...DOCTRINES.NAVAL, ...DOCTRINES.GROUND, ...DOCTRINES.LOGISTICS];
  const doc = all.find(d => d.id === id);
  if (!doc) return;
  if (!canAfford('P', doc.cost)) { log('Insufficient resources for doctrine.'); return; }
  if (!pay('P', doc.cost)) return;
  if (!Array.isArray(G.doctrines)) G.doctrines = [];
  G.doctrines.push(id);
  if (G.stats) G.stats.doctrinesUnlocked = clampInt(G.stats.doctrinesUnlocked, 0, 999999, 0) + 1;
  if (id === 'N_SHIELDS') {
    Object.values(G.fleets).filter(f => f && f.owner === 'P').forEach(f => {
      f.ships.forEach(sh => {
        const add = Math.round(safeNum(sh.maxShields, 0) * 0.20);
        sh.maxShields = clampInt(safeNum(sh.maxShields, 0) + add, 0, 9999, 0);
        sh.shields = clampInt(safeNum(sh.shields, 0) + add, 0, sh.maxShields, sh.maxShields);
      });
    });
  }
  if (id === 'G_ARMOR') {
    G.systems.forEach(sys => sys.planets.forEach(p => {
      Object.values(p.armies).filter(a => a && a.owner === 'P').forEach(a => {
        a.regs.forEach(r => {
          const add = Math.round(safeNum(r.maxHp, 50) * 0.20);
          r.maxHp = clampInt(safeNum(r.maxHp, 50) + add, 10, 9999, 50);
          r.hp = clampInt(safeNum(r.hp, r.maxHp) + add, 1, r.maxHp, r.maxHp);
          r.def = clampInt(safeNum(r.def, 10) + 3, 0, 200, 10);
        });
      });
    }));
  }
  refreshIncome();
  log(`Doctrine unlocked: ${doc.name} (${doc.desc}).`);
  saveCampaign();
  uiHooks.render();
}

export function repairFleet(fleetId) {
  const G = state.G;
  if (!G || state.combat) return;
  const f = G.fleets?.[fleetId];
  if (!f || f.owner !== 'P' || !Array.isArray(f.ships) || !f.ships.length) return;
  const cost = fleetRepairCost(f);
  if (!cost) return;
  if (!canAfford('P', cost)) { log('Insufficient resources for fleet repair.'); return; }
  if (!pay('P', cost)) return;
  f.ships.forEach(sh => {
    sh.hp = Math.max(1, safeNum(sh.maxHp, 100));
    sh.shields = Math.max(0, safeNum(sh.maxShields, 0));
  });
  log(`${f.name} repaired to full hull and shield integrity.`);
  saveCampaign();
  uiHooks.render();
}

export function repairArmy(planetId, armyId) {
  if (!state.G || state.combat) return;
  const found = findPlanet(planetId);
  if (!found) return;
  const army = found.planet.armies?.[armyId];
  if (!army || army.owner !== 'P' || !Array.isArray(army.regs) || !army.regs.length) return;
  const cost = armyRepairCost(army);
  if (!cost) return;
  if (!canAfford('P', cost)) { log('Insufficient resources for field repair.'); return; }
  if (!pay('P', cost)) return;
  army.regs.forEach(r => { r.hp = Math.max(1, safeNum(r.maxHp, 80)); });
  log(`${army.name} reinforced to full strength.`);
  saveCampaign();
  uiHooks.render();
}

export function assignFleetCommander(fleetId) {
  const G = state.G;
  if (!G || state.combat) return;
  const f = G.fleets?.[fleetId];
  if (!f || f.owner !== 'P' || f.commander || !Array.isArray(f.ships) || !f.ships.length) return;
  const cost = { c: 50, a: 0, m: 0 };
  if (!canAfford('P', cost)) { log('Need 50 CRD to commission a Fleet Admiral.'); return; }
  if (!pay('P', cost)) return;
  const picked = pick(ADMIRAL_POOL);
  if (!picked) return;
  f.commander = { ...picked };
  log(`${f.commander.name} (${f.commander.aura}) took command of ${f.name}.`);
  saveCampaign();
  uiHooks.render();
}

export function assignArmyCommander(planetId, armyId) {
  if (!state.G || state.combat) return;
  const found = findPlanet(planetId);
  if (!found) return;
  const army = found.planet.armies?.[armyId];
  if (!army || army.owner !== 'P' || army.commander || !Array.isArray(army.regs) || !army.regs.length) return;
  const cost = { c: 50, a: 0, m: 0 };
  if (!canAfford('P', cost)) { log('Need 50 CRD to commission a Ground Marshal.'); return; }
  if (!pay('P', cost)) return;
  const picked = pick(MARSHAL_POOL);
  if (!picked) return;
  army.commander = { ...picked };
  log(`${army.commander.name} (${army.commander.aura}) took command of ${army.name}.`);
  saveCampaign();
  uiHooks.render();
}

// ============================================================================
// SPACE ACTIONS
// ============================================================================
export function mergePlayerFleets(systemId) {
  const G = state.G;
  if (!G || state.combat || !systemId) return;
  const pFleets = getFleetsAt(systemId).filter(f => f.owner === 'P');
  if (pFleets.length < 2) return;
  const main = pFleets[0];
  for (let i = 1; i < pFleets.length; i++) {
    main.ships.push(...pFleets[i].ships);
    if (!main.commander && pFleets[i].commander) main.commander = pFleets[i].commander;
    if (pFleets[i].moved) main.moved = true;
    if (pFleets[i].acted) main.acted = true;
    delete G.fleets[pFleets[i].id];
  }
  pruneEmptyForces(G);
  state.selected = { type: 'fleet', id: main.id };
  selectAllUnitsForCurrent();
  log(`Merged squadrons into ${main.name} (${main.ships.length} ships).`);
  saveCampaign();
  uiHooks.render();
}

export function moveFleet(fleetId, targetSysId) {
  const G = state.G;
  if (!G || state.combat || state.turnInProgress) return;
  const f = G.fleets?.[fleetId];
  if (!f || f.owner !== 'P' || f.moved || !Array.isArray(f.ships) || !f.ships.length) return;
  if (!targetSysId || targetSysId === f.systemId) return;
  const home = G.systems.find(s => s.id === f.systemId);
  const target = G.systems.find(s => s.id === targetSysId);
  if (!home || !target || !Array.isArray(home.lanes) || !home.lanes.includes(targetSysId)) return;
  const pinnedBy = gravityLockedBy(f);
  if (pinnedBy) { log(`${f.name} is held by ${pinnedBy} and cannot jump out.`); return; }

  const chosen = f.ships.filter(sh => state.selectedUnitIds.has(sh.id));
  let movingFleet = f;
  if (chosen.length > 0 && chosen.length < f.ships.length) {
    f.ships = f.ships.filter(sh => !state.selectedUnitIds.has(sh.id));
    movingFleet = makeFleet('P', targetSysId, chosen);
    movingFleet.name = 'Solar Task Force';
    movingFleet.moved = true;
    G.fleets[movingFleet.id] = movingFleet;
    state.selected = { type: 'fleet', id: movingFleet.id };
    selectAllUnitsForCurrent();
    log(`Detached ${chosen.length} ship(s) (${summarizeShips(chosen)}) from ${f.name}.`);
  } else {
    f.systemId = targetSysId;
    f.moved = true;
  }

  if (target.intel === 'UNKNOWN') {
    target.intel = 'SURVEYED';
    log(`Fleet surveyed ${target.name}.`);
  }
  if (target.intel === 'SURVEYED') {
    target.intel = 'VISIBLE';
  }
  refreshSystemIntel();

  sfx.play('jump');
  state.jumpTrails.push({ x1: home.x, y1: home.y, x2: target.x, y2: target.y, life: 1.5, maxLife: 1.5, color: '#38bdf8' });
  if (state.jumpTrails.length > 16) state.jumpTrails.shift();
  G.selectedSystemId = targetSysId;
  if (target.planets.length) G.activePlanetId = target.planets[0].id;
  pruneEmptyForces(G);

  const enemies = getFleetsAt(targetSysId).filter(ef => ef.owner === 'E');
  if (enemies.length) {
    uiHooks.startNavalCombat(movingFleet, enemies[0]);
  } else {
    log(`${movingFleet.name} jumped to ${target.name} (${movingFleet.ships.length} ships).`);
    saveCampaign();
    uiHooks.render();
  }
}

export function buildShip(systemId, type) {
  const G = state.G;
  if (!G || state.combat) return;
  if (!SHIP_TYPES[type]) return;
  const sys = G.systems.find(s => s.id === systemId);
  if (!sys) return;
  const hasPort = sys.planets.some(p => !p.blockaded && p.sectors.some(s => s.type === 'SPACEPORT' && s.owner === 'P'));
  if (!hasPort) { log('Need a friendly unblocked Spaceport.'); return; }
  if (getFleetsAt(systemId).some(f => f.owner === 'E')) { log('Cannot build while enemy fleet present.'); return; }
  const cost = SHIP_TYPES[type].cost;
  if (!canAfford('P', cost)) { log('Insufficient resources.'); return; }
  if (!pay('P', cost)) return;
  let fleet = getFleetsAt(systemId).find(f => f.owner === 'P');
  if (!fleet) {
    fleet = makeFleet('P', systemId, []);
    G.fleets[fleet.id] = fleet;
  }
  fleet.ships.push(makeShip(type, 'P'));
  log(`Built ${SHIP_TYPES[type].name} at ${sys.name}.`);
  saveCampaign();
  uiHooks.render();
}

export function toggleBlockade(fleetId, planetId) {
  const G = state.G;
  if (!G || state.combat) return;
  const f = G.fleets?.[fleetId];
  const found = findPlanet(planetId);
  if (!f || !found || !f.ships?.length || f.systemId !== found.sys.id) return;
  if (getFleetsAt(found.sys.id).some(ef => ef.owner === 'E')) {
    log('Enemy fleet prevents orbital supremacy.');
    return;
  }
  found.planet.blockaded = !found.planet.blockaded;
  refreshIncome();
  log(found.planet.blockaded
    ? `Blockade established over ${found.planet.name}.`
    : `Blockade lifted over ${found.planet.name}.`);
  saveCampaign();
  uiHooks.render();
}

export function bombard(fleetId, planetId) {
  const G = state.G;
  if (!G || state.combat) return;
  const f = G.fleets?.[fleetId];
  const found = findPlanet(planetId);
  if (!f || !found || f.acted || !f.ships?.length || f.systemId !== found.sys.id) return;
  if (getFleetsAt(found.sys.id).some(ef => ef.owner === 'E')) return;
  f.acted = true;
  sfx.play('bombard');
  const hasShield = found.planet.sectors.some(s => s.type === 'SHIELD' && s.owner !== 'P');
  const charges = hasShield ? 1 : 2;
  found.planet.bombardment = clampInt(safeNum(found.planet.bombardment, 0) + charges, 0, 20, 0);
  found.planet.bombardmentFresh = true;
  log(`Orbital bombardment of ${found.planet.name}: +${charges} strike charge${charges > 1 ? 's' : ''}${hasShield ? ' (Shield Gen dampened)' : ''}.`);
  saveCampaign();
  uiHooks.render();
}

export function dropForces(fleetId, planetId) {
  const G = state.G;
  if (!G || state.combat) return;
  const f = G.fleets?.[fleetId];
  const found = findPlanet(planetId);
  if (!f || !found || !f.ships?.length || f.systemId !== found.sys.id) return;
  const transport = f.ships.find(s => s.type === 'TRANSPORT' && Array.isArray(s.cargo) && s.cargo.length);
  if (!transport) { log('No troops in transport.'); return; }
  let targetSec = found.planet.sectors.find(s => (s.type === 'LANDING' || s.type === 'SPACEPORT') && (s.owner === 'P' || !s.armyId));
  if (!targetSec) targetSec = found.planet.sectors.find(s => s.type === 'LANDING');
  if (!targetSec) return;

  if (targetSec.owner === 'E' || (targetSec.armyId && found.planet.armies[targetSec.armyId]?.owner === 'E')) {
    const invaders = {
      id: uid('army'),
      name: 'Drop Assault',
      owner: 'P',
      sectorId: null,
      moved: true,
      regs: transport.cargo.splice(0, transport.cargo.length)
    };
    if (!invaders.regs.length) return;
    uiHooks.startGroundCombat(found.planet, invaders, targetSec);
  } else {
    let army = targetSec.armyId ? found.planet.armies[targetSec.armyId] : null;
    if (!army) {
      army = { id: uid('army'), name: 'Drop Force', owner: 'P', sectorId: targetSec.id, moved: false, regs: [] };
      found.planet.armies[army.id] = army;
      targetSec.armyId = army.id;
    }
    while (transport.cargo.length && army.regs.length < 6) {
      army.regs.push(transport.cargo.shift());
    }
    targetSec.owner = 'P';
    found.planet.orbital = found.planet.sectors.every(s => s.owner === 'P') ? 'P' :
                           found.planet.sectors.every(s => s.owner === 'E') ? 'E' : 'C';
    updateSystemOwner(found.sys);
    refreshIncome();
    pruneEmptyForces(G);
    log(`Ground forces dropped at ${targetSec.name}.`);
    G.activePlanetId = found.planet.id;
    state.view = 'PLANET';
    uiHooks.onViewChange('PLANET');
    saveCampaign();
    uiHooks.render();
  }
}

export function embarkForces(planetId, armyId, fleetId) {
  const G = state.G;
  if (!G || state.combat) return;
  const found = findPlanet(planetId);
  if (!found) return;
  const { sys, planet } = found;
  if (planet.blockaded) { log('Blockade prevents troop embarkation.'); return; }
  const army = planet.armies?.[armyId];
  if (!army || army.owner !== 'P' || !Array.isArray(army.regs) || !army.regs.length) return;
  const sec = planet.sectors.find(s => s.armyId === armyId);
  if (!sec || (sec.type !== 'SPACEPORT' && sec.type !== 'LANDING')) {
    log('Army must be stationed at a Spaceport or Landing Zone to embark.');
    return;
  }
  const fleet = fleetId ? G.fleets?.[fleetId] : getFleetsAt(sys.id).find(f => f.owner === 'P' && transportFreeSlots(f) > 0);
  if (!fleet || !fleet.ships?.length || fleet.systemId !== sys.id) { log('No friendly transport with free capacity in orbit.'); return; }
  const cap = transportCapacity();
  const chosen = army.regs.filter(r => state.selectedUnitIds.has(r.id));
  const toLoad = chosen.length > 0 ? chosen : [...army.regs];
  let loaded = 0;
  for (const reg of toLoad) {
    const tr = fleet.ships.find(sh => sh.type === 'TRANSPORT' && (Array.isArray(sh.cargo) ? sh.cargo.length : 0) < cap);
    if (!tr) break;
    if (!Array.isArray(tr.cargo)) tr.cargo = [];
    tr.cargo.push(reg);
    const idx = army.regs.findIndex(r => r.id === reg.id);
    if (idx !== -1) army.regs.splice(idx, 1);
    loaded++;
  }
  if (!loaded) { log('Transports are at full capacity.'); return; }
  if (!army.regs.length) {
    sec.armyId = null;
    delete planet.armies[army.id];
    state.selected = { type: 'sector', id: sec.id };
  }
  pruneEmptyForces(G);
  selectAllUnitsForCurrent();
  log(`Embarked ${loaded} regiment(s) aboard ${fleet.name}.`);
  saveCampaign();
  uiHooks.render();
}

// ============================================================================
// PLANETARY ACTIONS
// ============================================================================
export function moveArmy(planet, armyId, targetSecId) {
  if (!state.G || state.combat || state.turnInProgress || !planet || !planet.armies) return;
  const army = planet.armies[armyId];
  if (!army || army.owner !== 'P' || army.moved || !Array.isArray(army.regs) || !army.regs.length) return;
  const src = planet.sectors.find(s => s.armyId === armyId);
  const dst = planet.sectors.find(s => s.id === targetSecId);
  if (!src || !dst || src.id === dst.id || !Array.isArray(src.links) || !src.links.includes(dst.id)) return;

  const chosen = army.regs.filter(r => state.selectedUnitIds.has(r.id));
  const isSplit = chosen.length > 0 && chosen.length < army.regs.length;
  const movingRegs = isSplit ? chosen : army.regs;

  if (dst.owner === 'P' || dst.owner === 'N') {
    if (dst.armyId) {
      const dstArmy = planet.armies[dst.armyId];
      if (!dstArmy || dstArmy.owner !== 'P') return;
      if (dstArmy.regs.length + movingRegs.length > 6) {
        log(`Cannot merge: destination army would exceed 6 regiments (${dstArmy.regs.length} + ${movingRegs.length}).`);
        return;
      }
      if (isSplit) {
        army.regs = army.regs.filter(r => !state.selectedUnitIds.has(r.id));
      } else {
        src.armyId = null;
        delete planet.armies[army.id];
      }
      dstArmy.regs.push(...movingRegs);
      dstArmy.moved = true;
      pruneEmptyForces(state.G);
      state.selected = { type: 'army', id: dstArmy.id, sectorId: dst.id };
      selectAllUnitsForCurrent();
      log(`Merged ${movingRegs.length} regiment(s) into ${dstArmy.name} at ${dst.name}.`);
      saveCampaign();
      uiHooks.render();
      return;
    }

    if (isSplit) {
      army.regs = army.regs.filter(r => !state.selectedUnitIds.has(r.id));
      const det = {
        id: uid('army'),
        name: 'Strike Detachment',
        owner: 'P',
        sectorId: dst.id,
        moved: true,
        regs: movingRegs
      };
      planet.armies[det.id] = det;
      dst.armyId = det.id;
      state.selected = { type: 'army', id: det.id, sectorId: dst.id };
      selectAllUnitsForCurrent();
      log(`Detached ${movingRegs.length} regiment(s) (${summarizeRegs(movingRegs)}) to ${dst.name}.`);
    } else {
      src.armyId = null;
      dst.armyId = army.id;
      army.sectorId = dst.id;
      army.moved = true;
      log(`${army.name} moved to ${dst.name}.`);
    }
    dst.owner = 'P';
    const owners = new Set(planet.sectors.map(s => s.owner));
    planet.orbital = owners.size === 1 ? [...owners][0] : 'C';
    const found = findPlanet(planet.id);
    if (found) updateSystemOwner(found.sys);
    refreshIncome();
    pruneEmptyForces(state.G);
    saveCampaign();
    uiHooks.render();
  } else {
    if (isSplit) {
      army.regs = army.regs.filter(r => !state.selectedUnitIds.has(r.id));
      const strike = {
        id: uid('army'),
        name: 'Assault Force',
        owner: 'P',
        sectorId: null,
        moved: true,
        regs: movingRegs
      };
      state.selected = { type: 'army', id: strike.id, sectorId: dst.id };
      selectAllUnitsForCurrent();
      uiHooks.startGroundCombat(planet, strike, dst);
    } else {
      army.moved = true;
      uiHooks.startGroundCombat(planet, army, dst);
    }
  }
}

export function buildSectorStructure(planetId, sectorId, buildKey) {
  if (!state.G || state.combat) return;
  const found = findPlanet(planetId);
  if (!found) return;
  const { planet } = found;
  if (planet.blockaded) { log('Blockade prevents surface construction.'); return; }
  const sec = planet.sectors.find(s => s.id === sectorId);
  if (!sec || sec.owner !== 'P') return;
  const b = BUILDING_TYPES[buildKey];
  if (!b) return;
  if (buildKey === 'FORTIFY') {
    if (safeNum(sec.fort, 0) >= 5) { log('Sector fortification is already at max level (5).'); return; }
  } else {
    if (sec.type === 'CAPITAL') { log('Cannot convert Capital Citadel.'); return; }
    if (sec.type === buildKey) { log(`Sector already operates as ${b.name}.`); return; }
  }
  if (!canAfford('P', b.cost)) { log('Insufficient resources.'); return; }
  if (!pay('P', b.cost)) return;

  if (buildKey === 'FORTIFY') {
    sec.fort = clampInt(safeNum(sec.fort, 0) + 1, 0, 5, 1);
    log(`Fortified ${sec.name} to Level ${sec.fort}.`);
  } else {
    sec.type = buildKey;
    const baseName = sec.name.split(' ').slice(0, -1).join(' ') || planet.name;
    const suffixMap = { SPACEPORT: 'Starport', HIVE: 'Forge', BATTERY: 'Battery', SHIELD: 'Dome' };
    sec.name = `${baseName} ${suffixMap[buildKey] || b.name}`;
    log(`Constructed ${b.name} at ${sec.name}.`);
  }
  refreshIncome();
  saveCampaign();
  uiHooks.render();
}

export function recruit(planetId, sectorId, type) {
  if (!state.G || state.combat || !REG_TYPES[type]) return;
  const found = findPlanet(planetId);
  if (!found) return;
  const { planet } = found;
  if (planet.blockaded) { log('Blockade prevents recruitment.'); return; }
  const sec = planet.sectors.find(s => s.id === sectorId);
  if (!sec || sec.type !== 'SPACEPORT' || sec.owner !== 'P') return;
  const cost = getRegCost(type);
  if (!canAfford('P', cost)) { log('Insufficient resources.'); return; }
  let army = sec.armyId ? planet.armies[sec.armyId] : null;
  if (army && army.regs.length >= 6) { log('Army is full (max 6).'); return; }
  if (!pay('P', cost)) return;
  if (!army) {
    army = { id: uid('army'), name: sec.name + ' Garrison', owner: 'P', sectorId: sec.id, moved: false, regs: [] };
    planet.armies[army.id] = army;
    sec.armyId = army.id;
  }
  army.regs.push(makeRegiment(type, 'P'));
  log(`Recruited ${REG_TYPES[type].name} at ${sec.name}.`);
  saveCampaign();
  uiHooks.render();
}

// ============================================================================
// END TURN, AI & HARDENED SAVE/LOAD
// ============================================================================
export function saveCampaign() {
  if (!state.G) return { ok: false, quotaExceeded: false, error: 'NO_ACTIVE_CAMPAIGN' };
  pruneEmptyForces(state.G);
  const envelope = {
    namespace: APP_STORAGE_NAMESPACE,
    schemaVersion: SAVE_SCHEMA_VERSION,
    savedAt: Date.now(),
    campaign: state.G
  };
  let serialized = '';
  try {
    serialized = JSON.stringify(envelope);
  } catch (err) {
    return { ok: false, quotaExceeded: false, error: err?.name || 'SERIALIZE_ERROR' };
  }
  const res = safeStorageSet(SAVE_KEY, serialized);
  if (!res.ok) {
    warnStorageOnce(res.quotaExceeded ? 'QUOTA_EXCEEDED' : res.error);
  }
  return res;
}

export function clearSavedCampaign() {
  safeStorageRemove(SAVE_KEY);
  for (const legacyKey of LEGACY_SAVE_KEYS) {
    safeStorageRemove(legacyKey);
  }
}

export function loadCampaign() {
  const keysToTry = [SAVE_KEY, ...LEGACY_SAVE_KEYS];
  for (const key of keysToTry) {
    const res = safeStorageGet(key);
    if (!res.ok) {
      warnStorageOnce(res.error);
      return null;
    }
    if (!res.value) continue;

    const parsed = safeJsonParse(res.value, null);
    if (!parsed) {
      if (key === SAVE_KEY) safeStorageRemove(SAVE_KEY);
      continue;
    }

    const validated = validateAndMigrateSave(parsed);
    if (!validated.ok || !validated.campaign) {
      if (key === SAVE_KEY) safeStorageRemove(SAVE_KEY);
      continue;
    }

    // Persist migrated legacy or older-schema saves into the current namespaced key
    if (key !== SAVE_KEY || validated.migrated) {
      const migratedEnvelope = {
        namespace: APP_STORAGE_NAMESPACE,
        schemaVersion: SAVE_SCHEMA_VERSION,
        savedAt: Date.now(),
        campaign: validated.campaign
      };
      try {
        safeStorageSet(SAVE_KEY, JSON.stringify(migratedEnvelope));
      } catch (_) {}
    }
    return validated.campaign;
  }
  return null;
}

export function endGalacticTurn() {
  const G = state.G;
  if (!G || state.combat || state.turnInProgress || state.enemyTurnPaused) return;
  state.turnInProgress = true;

  try {
    pruneEmptyForces(G);
    Object.values(G.fleets).forEach(f => {
      if (f && f.owner === 'P') { f.moved = false; f.acted = false; }
    });
    G.systems.forEach(sys => {
      sys.planets.forEach(p => {
        Object.values(p.armies).forEach(a => { if (a && a.owner === 'P') a.moved = false; });
        p.turn = clampInt(safeNum(p.turn, 1) + 1, 1, 99999, 1);
      });
    });

    performCycleRefit();
    applyIncome();
    showCycleToast(`--- Cycle ${String(G.turn).padStart(2, '0')} income applied ---`);

    const combatTriggered = enemyTurn();
    if (combatTriggered) {
      state.enemyTurnPaused = true;
      return;
    }

    finishEnemyTurn();
  } finally {
    if (!state.enemyTurnPaused) {
      state.turnInProgress = false;
    }
  }
}

export function enemyTurn() {
  const G = state.G;
  if (!G) return false;
  let combatTriggered = false;
  pruneEmptyForces(G);

  for (const f of Object.values(G.fleets).filter(fl => fl && fl.owner === 'E' && Array.isArray(fl.ships) && fl.ships.length > 0)) {
    if (f.moved) continue;
    if (gravityLockedBy(f)) { f.moved = true; continue; }
    const home = G.systems.find(s => s.id === f.systemId);
    if (!home || !Array.isArray(home.lanes) || !home.lanes.length) continue;
    const targets = home.lanes.map(id => G.systems.find(s => s.id === id)).filter(Boolean);
    if (!targets.length) continue;
    let dest = targets.find(t => getFleetsAt(t.id).some(pf => pf.owner === 'P'));
    if (!dest) dest = pick(targets);
    if (!dest || dest.id === f.systemId) continue;
    f.systemId = dest.id;
    f.moved = true;
    const playerFleets = getFleetsAt(dest.id).filter(pf => pf.owner === 'P');
    if (playerFleets.length && !state.combat) {
      uiHooks.startNavalCombat(playerFleets[0], f);
      combatTriggered = true;
      break;
    }
    log(`Enemy fleet arrived at ${dest.name}.`);
  }

  // A live engagement pauses the remainder of the enemy strategic turn.
  if (combatTriggered) return true;

  runEnemyGroundActions();
  return false;
}

function runEnemyGroundActions() {
  const G = state.G;
  if (!G) return;
  G.systems.forEach(sys => {
    sys.planets.forEach(p => {
      Object.values(p.armies).filter(a => a && a.owner === 'E' && !a.moved && a.regs?.length).forEach(army => {
        const sec = p.sectors.find(s => s.armyId === army.id);
        if (!sec || !Array.isArray(sec.links)) return;
        const adjPlayer = sec.links
          .map(id => p.sectors.find(s => s.id === id))
          .find(s => s && s.owner === 'P');
        if (adjPlayer && armyPower(army) > 80) {
          army.moved = true;
          const defArmy = adjPlayer.armyId ? p.armies[adjPlayer.armyId] : null;
          const atkP = armyPower(army);
          const defP = defArmy ? armyPower(defArmy) : 40;
          if (atkP >= defP) {
            if (defArmy) {
              defArmy.regs = defArmy.regs.filter(r => (r.hp -= Math.floor(safeNum(r.maxHp, 80) * 0.6)) > 0);
              if (!defArmy.regs.length) {
                delete p.armies[defArmy.id];
                adjPlayer.armyId = null;
              }
            }
            sec.armyId = null;
            adjPlayer.owner = 'E';
            adjPlayer.armyId = army.id;
            army.sectorId = adjPlayer.id;
            const owners = new Set(p.sectors.map(s => s.owner));
            p.orbital = owners.size === 1 ? [...owners][0] : 'C';
            updateSystemOwner(sys);
            log(`Enemy captured ${adjPlayer.name} on ${p.name}!`);
          } else {
            army.regs = army.regs.filter(r => (r.hp -= Math.floor(safeNum(r.maxHp, 80) * 0.5)) > 0);
            if (!army.regs.length) {
              delete p.armies[army.id];
              sec.armyId = null;
            }
            log(`Enemy assault on ${adjPlayer.name} repelled.`);
          }
        } else {
          army.moved = true;
        }
      });
      Object.values(p.armies).forEach(a => { if (a) a.moved = false; });
    });
  });

  Object.values(G.fleets).forEach(f => {
    if (f && f.owner === 'E') { f.moved = false; f.acted = false; }
  });
  pruneEmptyForces(G);
}

export function finishEnemyTurn() {
  const G = state.G;
  if (!G) return;
  // Only complete a cycle when a galactic turn is actually in progress or resuming from combat
  if (!state.turnInProgress && !state.enemyTurnPaused) {
    return;
  }
  const curTurn = clampInt(G.turn, 1, 99999, 1);
  if (state.lastCompletedTurn >= curTurn) {
    state.enemyTurnPaused = false;
    state.turnInProgress = false;
    return;
  }

  if (state.enemyTurnPaused) {
    state.enemyTurnPaused = false;
    runEnemyGroundActions();
  }
  state.turnInProgress = false;
  state.lastCompletedTurn = curTurn;
  G.turn = clampInt(curTurn + 1, 1, 99999, curTurn + 1);
  pruneEmptyForces(G);
  refreshSystemIntel();
  refreshIncome();
  saveCampaign();
  uiHooks.onTurnChange(G.turn);
  uiHooks.render();
}
