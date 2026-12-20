// ============================================================================
// GAME DATA, BALANCE CONSTANTS, FACTIONS, DOCTRINES & BIOME THEMES
// ============================================================================
export const SHIP_TYPES = {
  CORVETTE:    { name: 'Corvette',    hp: 40, shields: 20, fire: 12, cost: { c: 20, a: 40,  m: 0 }, desc: 'Fast interceptor • 12 ATK / 40 HP' },
  CRUISER:     { name: 'Cruiser',     hp: 90, shields: 50, fire: 28, cost: { c: 50, a: 120, m: 0 }, desc: 'Heavy line warship • 28 ATK / 90 HP' },
  CARRIER:     { name: 'Carrier',     hp: 70, shields: 40, fire: 18, cost: { c: 60, a: 140, m: 0 }, desc: 'Fleet command hull • 18 ATK / 70 HP' },
  TRANSPORT:   { name: 'Transport',   hp: 50, shields: 15, fire: 6,  cost: { c: 30, a: 60,  m: 0 }, cargo: 4, desc: 'Troop lander (4 reg) • 6 ATK / 50 HP' },
  INTERDICTOR: { name: 'Interdictor', hp: 65, shields: 35, fire: 14, cost: { c: 45, a: 95,  m: 0 }, desc: 'Gravity-well hull • 14 ATK / 65 HP' }
};

export const REG_TYPES = {
  INFANTRY:   { name: 'Infantry',   hp: 100, atk: 18, def: 16, range: 2, cost: { c: 15, a: 0,  m: 30 }, desc: 'Line troops • 18 ATK / 100 HP / RNG 2' },
  SKIRMISHER: { name: 'Skirmisher', hp: 70,  atk: 14, def: 10, range: 4, cost: { c: 20, a: 0,  m: 30 }, desc: 'Light recon • 14 ATK / 70 HP / RNG 4' },
  MECH:       { name: 'Mech Cav',   hp: 120, atk: 26, def: 18, range: 2, cost: { c: 0,  a: 50, m: 25 }, desc: 'Armored assault • 26 ATK / 120 HP / RNG 2' },
  ARTILLERY:  { name: 'Artillery',  hp: 60,  atk: 32, def: 8,  range: 5, cost: { c: 0,  a: 55, m: 20 }, desc: 'Long-range fire • 32 ATK / 60 HP / RNG 5' }
};

export const SECTOR_TYPES = {
  LANDING:   { label: 'Landing Zone',    code: 'LZ', income: { c: 10, a: 0,  m: 0  } },
  SPACEPORT: { label: 'Spaceport',       code: 'SP', income: { c: 0,  a: 0,  m: 25 } },
  BATTERY:   { label: 'Orbital Battery', code: 'OB', income: { c: 10, a: 0,  m: 0  } },
  SHIELD:    { label: 'Shield Gen',      code: 'SG', income: { c: 10, a: 0,  m: 0  } },
  HIVE:      { label: 'Industrial Hive', code: 'IH', income: { c: 0,  a: 30, m: 0  } },
  CAPITAL:   { label: 'Capital Citadel', code: 'HQ', income: { c: 40, a: 0,  m: 0  } }
};

export const BUILDING_TYPES = {
  FORTIFY:   { name: 'Fortify (+1 Fort)', type: 'FORTIFY',   cost: { c: 25, a: 20, m: 0 }, desc: 'Reinforce sector defenses (+2 DEF per level)' },
  SPACEPORT: { name: 'Spaceport',         type: 'SPACEPORT', cost: { c: 60, a: 80, m: 0 }, desc: 'Enables shipyard & troop recruitment (+25 MNP)' },
  HIVE:      { name: 'Industrial Hive',   type: 'HIVE',      cost: { c: 45, a: 50, m: 0 }, desc: 'Heavy alloy refinery (+30 ALY per cycle)' },
  BATTERY:   { name: 'Orbital Battery',   type: 'BATTERY',   cost: { c: 35, a: 45, m: 0 }, desc: 'Planetary defense grid (+10 CRD per cycle)' },
  SHIELD:    { name: 'Shield Gen',        type: 'SHIELD',    cost: { c: 40, a: 40, m: 0 }, desc: 'Reduces orbital bombardment impact (+10 CRD)' }
};

export const FACTIONS = {
  SOLAR_VANGUARD: {
    id: 'SOLAR_VANGUARD',
    name: 'Solar Vanguard',
    shipPrefix: 'SNS ',
    fleetName: 'Solar Squadron',
    hullMult: 1.0,
    shieldMult: 1.0,
    fastSpeedMult: 1.0
  },
  IRON_HEGEMONY: {
    id: 'IRON_HEGEMONY',
    name: 'Iron Hegemony',
    shipPrefix: 'IHS ',
    fleetName: 'Hegemony Flotilla',
    hullMult: 1.0,
    shieldMult: 1.0,
    fastSpeedMult: 1.0
  }
};

export const DOCTRINES = {
  NAVAL: [
    { id: 'N_SHIELDS', name: 'Aegis Capacitors',  cost: { c: 90,  a: 70,  m: 0  }, desc: '+20% max ship shields across all squadrons' },
    { id: 'N_ENGINES', name: 'Vector Thrusters',  cost: { c: 80,  a: 60,  m: 0  }, desc: '+12% naval combat engine speed' },
    { id: 'N_WEAPONS', name: 'Focused Batteries', cost: { c: 110, a: 90,  m: 0  }, desc: '+15% ship weapon damage' }
  ],
  GROUND: [
    { id: 'G_ARMOR',   name: 'Composite Plating', cost: { c: 80,  a: 80,  m: 20 }, desc: '+20% regiment HP and +3 DEF' },
    { id: 'G_BARRAGE', name: 'Fire Control Grid', cost: { c: 95,  a: 75,  m: 20 }, desc: '+15% ground ATK and +10% weapon range' }
  ],
  LOGISTICS: [
    { id: 'L_TRANSPORT', name: 'Drop Pod Racks',     cost: { c: 70,  a: 50, m: 20 }, desc: '+2 transport troop capacity' },
    { id: 'L_ECONOMY',   name: 'Sector Clearing',    cost: { c: 100, a: 40, m: 0  }, desc: '+15% credit and alloy income' },
    { id: 'L_RECRUIT',   name: 'Rapid Conscription', cost: { c: 75,  a: 30, m: 25 }, desc: '-15% regiment recruitment cost' }
  ]
};

export const ADMIRAL_POOL = [
  { name: 'Adm. Vance', aura: '+10% Fire Rate',    fireRateMult: 1.10, speedMult: 1.00, rangeMult: 1.00 },
  { name: 'Adm. Kael',  aura: '+12% Engine Speed', fireRateMult: 1.00, speedMult: 1.12, rangeMult: 1.00 },
  { name: 'Adm. Lyra',  aura: '+12% Weapon Range', fireRateMult: 1.00, speedMult: 1.00, rangeMult: 1.12 }
];

export const MARSHAL_POOL = [
  { name: 'Mar. Orlov',  aura: '+10% Fire Rate',        fireRateMult: 1.10, speedMult: 1.00, rangeMult: 1.00 },
  { name: 'Mar. Rhea',   aura: '+12% Squad Mobility',   fireRateMult: 1.00, speedMult: 1.12, rangeMult: 1.00 },
  { name: 'Mar. Thorne', aura: '+12% Engagement Range', fireRateMult: 1.00, speedMult: 1.00, rangeMult: 1.12 }
];

export const PLANET_THEMES = {
  's0-p': { biome: 'DESERT',     name: 'Helios Dune Wastes',      fill: 'rgba(48, 37, 22, 0.92)', stroke: 'rgba(251, 191, 36, 0.55)',  core: 'rgba(245, 158, 11, 0.18)', ground: '#a8793d', accent: '#e8bd72', haze: 'rgba(231,177,91,0.16)' },
  's1-p': { biome: 'JUNGLE',     name: 'Aurelia Verdant Wilds',   fill: 'rgba(9, 38, 29, 0.93)',  stroke: 'rgba(52, 211, 153, 0.52)',  core: 'rgba(16, 185, 129, 0.18)', ground: '#315b42', accent: '#83c77b', haze: 'rgba(63,160,105,0.17)' },
  's2-p': { biome: 'ICE',        name: 'Kestrel Frozen Shelf',    fill: 'rgba(17, 37, 55, 0.94)', stroke: 'rgba(125, 211, 252, 0.56)', core: 'rgba(56, 189, 248, 0.18)', ground: '#7397aa', accent: '#c6edf7', haze: 'rgba(142,205,230,0.18)' },
  's3-p': { biome: 'INDUSTRIAL', name: 'Ferrum Foundry Expanse',  fill: 'rgba(39, 29, 30, 0.94)', stroke: 'rgba(251, 113, 133, 0.52)', core: 'rgba(244, 63, 94, 0.17)',  ground: '#51474a', accent: '#d17a55', haze: 'rgba(180,95,75,0.15)' },
  's4-p': { biome: 'JUNGLE',     name: 'Veridia Canopy Frontier', fill: 'rgba(10, 39, 37, 0.93)', stroke: 'rgba(45, 212, 191, 0.52)',  core: 'rgba(20, 184, 166, 0.18)', ground: '#28564b', accent: '#9bd18b', haze: 'rgba(39,166,145,0.16)' },
  's5-p': { biome: 'CRYSTAL',    name: 'Obsidian Shard Fields',   fill: 'rgba(29, 19, 39, 0.94)', stroke: 'rgba(192, 132, 252, 0.54)', core: 'rgba(147, 51, 234, 0.18)', ground: '#44334f', accent: '#c4a2f0', haze: 'rgba(139,92,190,0.17)' },
  's6-p': { biome: 'DARK',       name: 'Nyx Umbral Badlands',     fill: 'rgba(17, 21, 43, 0.95)', stroke: 'rgba(129, 140, 248, 0.54)', core: 'rgba(99, 102, 241, 0.18)', ground: '#343b5c', accent: '#9da9e9', haze: 'rgba(94,103,181,0.16)' },
  's7-p': { biome: 'VOLCANIC',   name: 'Vulkite Magma Barrens',   fill: 'rgba(49, 23, 13, 0.95)', stroke: 'rgba(251, 146, 60, 0.58)',  core: 'rgba(249, 115, 22, 0.2)',  ground: '#553027', accent: '#ff9a45', haze: 'rgba(220,83,34,0.2)' },
  's8-p': { biome: 'URBAN',      name: 'Citadel Ruined Megacity', fill: 'rgba(35, 20, 31, 0.95)', stroke: 'rgba(251, 113, 133, 0.56)', core: 'rgba(225, 29, 72, 0.18)',  ground: '#48404b', accent: '#c2a3a8', haze: 'rgba(161,87,111,0.16)' },
  's9-p': { biome: 'BARREN',     name: 'Outpost Dust Flats',      fill: 'rgba(21, 33, 47, 0.94)', stroke: 'rgba(148, 163, 184, 0.5)',  core: 'rgba(100, 116, 139, 0.17)', ground: '#53606b', accent: '#aab8c2', haze: 'rgba(119,147,166,0.15)' }
};

export const ARENA_W = 1400;
export const ARENA_H = 900;

export const COMBAT_AI_ACCURACY = 0.85;
export const COMBAT_PLAYER_DASH_CD = 1.9;
export const COMBAT_ROUT_THRESHOLD = 0.15;
export const MAX_ACTIVE_OBJECTIVE_REINFORCEMENTS_PER_SIDE = 4;

export const DIFFICULTY = {
  EASY:   { label: 'Cadet',     aiIncomeMult: 0.9, aiAccuracy: 0.72 },
  NORMAL: { label: 'Commander', aiIncomeMult: 1.1, aiAccuracy: 0.85 },
  HARD:   { label: 'Admiral',   aiIncomeMult: 1.3, aiAccuracy: 0.95 }
};

export const COMBAT_MATCHUP = {
  NAVAL: {
    CORVETTE:    { CORVETTE: 1.0,  CRUISER: 0.6,  CARRIER: 1.4,  TRANSPORT: 1.6, INTERDICTOR: 1.1 },
    CRUISER:     { CORVETTE: 1.35, CRUISER: 1.0,  CARRIER: 0.85, TRANSPORT: 1.5, INTERDICTOR: 1.2 },
    CARRIER:     { CORVETTE: 1.10, CRUISER: 1.55, CARRIER: 1.0,  TRANSPORT: 1.8, INTERDICTOR: 1.1 },
    TRANSPORT:   { CORVETTE: 0.5,  CRUISER: 0.4,  CARRIER: 0.6,  TRANSPORT: 1.0, INTERDICTOR: 0.5 },
    INTERDICTOR: { CORVETTE: 1.15, CRUISER: 0.8,  CARRIER: 1.0,  TRANSPORT: 1.4, INTERDICTOR: 1.0 }
  },
  GROUND: {
    INFANTRY:   { INFANTRY: 1.0,  SKIRMISHER: 0.9, MECH: 0.85, ARTILLERY: 1.45 },
    SKIRMISHER: { INFANTRY: 1.1,  SKIRMISHER: 1.0, MECH: 0.75, ARTILLERY: 1.25 },
    MECH:       { INFANTRY: 1.25, SKIRMISHER: 1.2, MECH: 1.0,  ARTILLERY: 0.85 },
    ARTILLERY:  { INFANTRY: 0.75, SKIRMISHER: 0.7, MECH: 1.35, ARTILLERY: 1.0 }
  }
};
