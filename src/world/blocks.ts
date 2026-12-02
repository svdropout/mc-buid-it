// Block appearance: a flat color and a coarse shape per block name.
// Colors are hand-picked approximations, not game textures.

export type Shape = 'none' | 'cube' | 'cross' | 'flat' | 'liquid';

export interface BlockInfo {
  name: string; // e.g. "minecraft:stone"
  color: [number, number, number];
  shape: Shape;
  /** True if this block fully hides the faces of blocks next to it. */
  occludes: boolean;
}

const hex = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

const EXACT: Record<string, number> = {
  stone: 0x7f7f7f, deepslate: 0x4d4d50, cobbled_deepslate: 0x4a4a4d, polished_deepslate: 0x484849,
  granite: 0x9a6b58, diorite: 0xbcbcbc, andesite: 0x8a8a8a, tuff: 0x6c6d66, calcite: 0xdfe0dc,
  dirt: 0x8b5e3c, coarse_dirt: 0x77553b, rooted_dirt: 0x90674b, grass_block: 0x6aa84f, podzol: 0x5b3d1f,
  mycelium: 0x6f6266, dirt_path: 0x947a41, farmland: 0x51341c, mud: 0x3c393d, clay: 0xa0a6b3,
  sand: 0xdbcf9f, red_sand: 0xbe6621, sandstone: 0xd8cb9b, red_sandstone: 0xb5621f, gravel: 0x857f7c,
  suspicious_sand: 0xd6c899, suspicious_gravel: 0x80797a,
  water: 0x3f76e4, bubble_column: 0x3f76e4, lava: 0xd35a10, bedrock: 0x555555,
  obsidian: 0x14121e, crying_obsidian: 0x2a0d4a,
  netherrack: 0x6f3634, soul_sand: 0x513e32, soul_soil: 0x4b3a2f, basalt: 0x4f4f55,
  polished_basalt: 0x5d5d63, blackstone: 0x2a2328, magma_block: 0x8e3f15, glowstone: 0xd9b15c,
  nether_wart_block: 0x7b0b0b, warped_wart_block: 0x167a7a, crimson_nylium: 0x852224,
  warped_nylium: 0x2b7265, shroomlight: 0xf09b4c, nether_bricks: 0x2c161a,
  end_stone: 0xdbdea0, end_stone_bricks: 0xdadb9e, purpur_block: 0xa77aa7, purpur_pillar: 0xab81ab,
  snow: 0xf0fafa, snow_block: 0xf0fafa, powder_snow: 0xf7fdfd,
  ice: 0x91b4fe, packed_ice: 0x8db4fa, blue_ice: 0x74a8fd,
  terracotta: 0x985e43, moss_block: 0x596d2d, moss_carpet: 0x596d2d,
  sculk: 0x0d1e24, sculk_vein: 0x0d2a30, sculk_sensor: 0x0f5a6a, sculk_catalyst: 0x0e2a30,
  sculk_shrieker: 0x2c3d33, reinforced_deepslate: 0x50544f,
  amethyst_block: 0x8662bf, budding_amethyst: 0x8a5fc4, amethyst_cluster: 0xa47fd6,
  dripstone_block: 0x866b5c, pointed_dripstone: 0x866b5c,
  coal_ore: 0x3a3a3a, deepslate_coal_ore: 0x2f2f32,
  iron_ore: 0xd8af93, deepslate_iron_ore: 0xb59682,
  copper_ore: 0xc76c4b, deepslate_copper_ore: 0xa8644c,
  gold_ore: 0xfcee4b, deepslate_gold_ore: 0xe5d441, nether_gold_ore: 0xf6cf4c,
  redstone_ore: 0xe01010, deepslate_redstone_ore: 0xc01010,
  emerald_ore: 0x17dd62, deepslate_emerald_ore: 0x14c057,
  lapis_ore: 0x1d47a6, deepslate_lapis_ore: 0x1a3f94,
  diamond_ore: 0x5decf5, deepslate_diamond_ore: 0x4fd0d8,
  nether_quartz_ore: 0xe8e0d6, ancient_debris: 0x654740,
  raw_iron_block: 0xa6876b, raw_gold_block: 0xdda92e, raw_copper_block: 0x9a6a4f,
  iron_block: 0xdcdcdc, gold_block: 0xf6d03d, diamond_block: 0x62ede4, emerald_block: 0x2ad457,
  lapis_block: 0x1f43a6, redstone_block: 0xaa1a0a, coal_block: 0x101010, netherite_block: 0x423d3f,
  cobblestone: 0x7a7a7a, mossy_cobblestone: 0x6e7a5a, stone_bricks: 0x7a7a7a,
  mossy_stone_bricks: 0x737b62, cracked_stone_bricks: 0x767676, chiseled_stone_bricks: 0x777777,
  smooth_stone: 0x9e9e9e, bricks: 0x966054, mud_bricks: 0x89684f, packed_mud: 0x8e6b50,
  quartz_block: 0xebe5de, prismarine: 0x63a19a, prismarine_bricks: 0x63ab9e,
  dark_prismarine: 0x345c4c, sea_lantern: 0xacc8be, sponge: 0xc4c04f, wet_sponge: 0xaba64a,
  spawner: 0x1a2a3a, trial_spawner: 0x2a3a4a, vault: 0x3a4a52, chest: 0xa2772a, trapped_chest: 0xa2772a,
  ender_chest: 0x0f2a2a, barrel: 0x86643b, crafting_table: 0x7b5a34, furnace: 0x6e6e6e,
  bookshelf: 0x6b5131, hay_block: 0xa68c0c, melon: 0x6f9a22, pumpkin: 0xc47616, carved_pumpkin: 0xc47616,
  jack_o_lantern: 0xd98a1d, cactus: 0x5a8a2a, sugar_cane: 0x94c065, bamboo: 0x5d8a1f, kelp: 0x56862a,
  kelp_plant: 0x56862a, seagrass: 0x3a7a1a, tall_seagrass: 0x3a7a1a, lily_pad: 0x208030,
  short_grass: 0x6aa84f, grass: 0x6aa84f, tall_grass: 0x6aa84f, fern: 0x5c9a46, large_fern: 0x5c9a46,
  dead_bush: 0x6b4f29, vine: 0x4a7a2c, glow_lichen: 0x70837a, cobweb: 0xe0e0e0,
  torch: 0xffd25f, wall_torch: 0xffd25f, soul_torch: 0x6fd3e0, soul_wall_torch: 0x6fd3e0,
  lantern: 0xe0a040, soul_lantern: 0x60c0c0, end_portal_frame: 0x3b6b5b, end_portal: 0x050510,
  nether_portal: 0x6a1fc0, end_gateway: 0x050510, rail: 0x8b7a5a, powered_rail: 0xa08a3a,
  detector_rail: 0x8a6a5a, activator_rail: 0x8a5a4a, beacon: 0x75e2d9, tnt: 0xd24a2a,
  slime_block: 0x6fc05b, honey_block: 0xf0a41e, target: 0xe2c1a5, note_block: 0x5a3a2a,
  jukebox: 0x5a3a2a, dried_kelp_block: 0x3a4a2a, bone_block: 0xe1ddc9, chain: 0x3a3e48,
  iron_bars: 0x8a8a8a, ladder: 0x8a6a3a, scaffolding: 0xc0a050,
  mangrove_roots: 0x4a3b2a, muddy_mangrove_roots: 0x463b35, azalea: 0x5f7d2f, flowering_azalea: 0x7a7d5f,
  big_dripleaf: 0x6f9a2a, small_dripleaf: 0x6f9a2a, spore_blossom: 0xd770a0, hanging_roots: 0x9a6a4a,
  cave_vines: 0x5a7a2a, cave_vines_plant: 0x5a7a2a, weeping_vines: 0x8a1a1a, twisting_vines: 0x1a8a7a,
  crimson_roots: 0x8a1a2a, warped_roots: 0x1a8a7a, nether_sprouts: 0x1a9a8a, crimson_fungus: 0xa02a2a,
  warped_fungus: 0x2a9a8a, brown_mushroom: 0x9a7a5a, red_mushroom: 0xc02a2a,
  brown_mushroom_block: 0x947459, red_mushroom_block: 0xc02a2a, mushroom_stem: 0xcbc4b9,
  chorus_plant: 0x5a3a5a, chorus_flower: 0x8a6a8a, dragon_egg: 0x0c0910,
};

const DYES: Record<string, number> = {
  white: 0xe9ecec, orange: 0xf07613, magenta: 0xbd44b3, light_blue: 0x3aafd9, yellow: 0xf8c527,
  lime: 0x70b919, pink: 0xed8dac, gray: 0x3e4447, light_gray: 0x8e8e86, cyan: 0x158991,
  purple: 0x792aac, blue: 0x35399d, brown: 0x724728, green: 0x546d1b, red: 0xa12722, black: 0x141519,
};

const WOOD: Record<string, [log: number, planks: number, leaves: number]> = {
  oak: [0x6b5131, 0xa2834f, 0x4a7a2c],
  spruce: [0x3a2a16, 0x735531, 0x3b5e3b],
  birch: [0xd7d3c8, 0xc0af79, 0x5c8b3e],
  jungle: [0x56461d, 0xa07351, 0x3f8f1f],
  acacia: [0x676157, 0xa85a32, 0x5a8a20],
  dark_oak: [0x3c2e1a, 0x432b14, 0x3a6b1e],
  pale_oak: [0x8a8580, 0xe0d8d5, 0x7a8a7a],
  mangrove: [0x54432f, 0x773631, 0x4d8a2a],
  cherry: [0x3a2329, 0xe3b3ad, 0xe8a6c7],
  bamboo: [0x7a8a2a, 0xc1ad50, 0x5d8a1f],
  crimson: [0x5c1934, 0x653047, 0x7b0b0b],
  warped: [0x3a3a4d, 0x2b6963, 0x167a7a],
  azalea: [0x6b5131, 0xa2834f, 0x5f7d2f],
  flowering_azalea: [0x6b5131, 0xa2834f, 0x6f7d3f],
};

const NONE = new Set([
  'air', 'cave_air', 'void_air', 'light', 'structure_void', 'barrier', 'moving_piston',
]);

const CROSS_WORDS = [
  'sapling', 'tulip', 'flower', 'mushroom', 'fungus', 'roots', 'sprouts', 'vines', 'bush',
  'grass', 'fern', 'seagrass', 'kelp', 'sugar_cane', 'bamboo', 'torch', 'cobweb', 'dripleaf',
  'propagule', 'spore_blossom', 'hanging_roots', 'coral', 'pickle', 'eyeblossom',
];
const CROSS_EXACT = new Set([
  'dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'oxeye_daisy', 'cornflower',
  'lily_of_the_valley', 'wither_rose', 'sunflower', 'lilac', 'rose_bush', 'peony', 'torchflower',
  'pitcher_plant', 'pitcher_crop', 'torchflower_crop', 'wheat', 'carrots', 'potatoes', 'beetroots',
  'melon_stem', 'pumpkin_stem', 'attached_melon_stem', 'attached_pumpkin_stem', 'nether_wart',
  'sweet_berry_bush', 'cave_vines', 'cave_vines_plant', 'chain', 'end_rod', 'lightning_rod',
  'amethyst_cluster', 'large_amethyst_bud', 'medium_amethyst_bud', 'small_amethyst_bud',
  'pointed_dripstone', 'lever', 'tripwire', 'tripwire_hook', 'iron_bars', 'vine', 'firefly_bush',
]);
const FLAT_WORDS = [
  'carpet', 'rail', 'pressure_plate', 'redstone_wire', 'repeater', 'comparator', 'lily_pad',
  'petals', 'leaf_litter', 'glow_lichen', 'sculk_vein', 'ladder', 'button', 'sign', 'banner',
  'frogspawn', 'daylight_detector', 'snow', 'resin_clump', 'wildflowers',
];
const SEE_THROUGH_WORDS = [
  'leaves', 'glass', 'slab', 'stairs', 'fence', 'door', 'pane', 'chest', 'spawner', 'vault',
  'beacon', 'anvil', 'bed', 'bell', 'campfire', 'lantern', 'cauldron', 'hopper', 'brewing_stand',
  'enchanting_table', 'lectern', 'scaffolding', 'honey_block', 'slime_block', 'candle', 'head',
  'skull', 'pot', 'cake', 'cactus', 'chorus', 'composter', 'grindstone', 'stonecutter', 'bars',
  'farmland', 'dirt_path', 'mangrove_roots', 'azalea', 'portal', 'conduit', 'piston', 'shulker',
  'heavy_core', 'trial_spawner', 'crafter', 'dragon_egg', 'turtle_egg', 'sniffer_egg',
];

function short(name: string): string {
  return name.startsWith('minecraft:') ? name.slice(10) : name;
}

function hashColor(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  // Muted, mid-brightness colors.
  const r = 70 + (h & 0x7f), g = 70 + ((h >>> 8) & 0x7f), b = 70 + ((h >>> 16) & 0x7f);
  return (r << 16) | (g << 8) | b;
}

function colorFor(id: string): number {
  if (id in EXACT) return EXACT[id];
  for (const [dye, c] of Object.entries(DYES)) {
    if (id.startsWith(dye + '_')) {
      if (id.includes('terracotta')) return shade(c, 0.7);
      if (/(wool|concrete|glass|carpet|bed|banner|candle|shulker|powder)/.test(id)) return c;
    }
  }
  for (const [wood, [log, planks, leaves]] of Object.entries(WOOD)) {
    if (!id.startsWith(wood + '_') && !id.startsWith('stripped_' + wood + '_')) continue;
    if (id.endsWith('_leaves')) return leaves;
    if (/(_log|_wood|_stem|_hyphae|_block)$/.test(id)) return id.startsWith('stripped_') ? planks : log;
    return planks;
  }
  if (id.includes('copper')) {
    if (id.includes('oxidized')) return 0x52a385;
    if (id.includes('weathered')) return 0x6c9f6e;
    if (id.includes('exposed')) return 0xa1806b;
    return 0xc06c50;
  }
  const prefixes: [string, number][] = [
    ['deepslate', 0x4d4d50], ['blackstone', 0x2a2328], ['polished_blackstone', 0x353038],
    ['nether_brick', 0x2c161a], ['red_nether_brick', 0x450709], ['quartz', 0xebe5de],
    ['prismarine', 0x63a19a], ['purpur', 0xa77aa7], ['end_stone', 0xdadb9e],
    ['sandstone', 0xd8cb9b], ['smooth_sandstone', 0xd8cb9b], ['cut_sandstone', 0xd8cb9b],
    ['red_sandstone', 0xb5621f], ['stone_brick', 0x7a7a7a], ['mossy', 0x6e7a5a],
    ['cobblestone', 0x7a7a7a], ['brick', 0x966054], ['granite', 0x9a6b58], ['polished_granite', 0x9a6b58],
    ['diorite', 0xbcbcbc], ['polished_diorite', 0xc0c0c0], ['andesite', 0x8a8a8a],
    ['polished_andesite', 0x868886], ['tuff', 0x6c6d66], ['polished_tuff', 0x626862], ['mud_brick', 0x89684f],
    ['stone', 0x7f7f7f], ['smooth_stone', 0x9e9e9e], ['infested_', 0x7f7f7f],
  ];
  for (const [p, c] of prefixes) if (id.startsWith(p)) return c;
  if (id.endsWith('coral_block') || id.endsWith('coral') || id.endsWith('coral_fan')) {
    if (id.startsWith('dead')) return 0x857f7c;
    if (id.startsWith('tube')) return 0x3156d0; if (id.startsWith('brain')) return 0xcf5ba0;
    if (id.startsWith('bubble')) return 0xa31ca3; if (id.startsWith('fire')) return 0xa3232f;
    if (id.startsWith('horn')) return 0xd8c842;
  }
  if (id.includes('flower') || CROSS_EXACT.has(id)) return 0xc06090;
  if (id.includes('glass')) return 0xc0d8e0;
  if (id.includes('ore')) return 0x9a9a9a;
  return hashColor(id);
}

function shade(c: number, f: number): number {
  const [r, g, b] = hex(c);
  return (Math.round(r * f) << 16) | (Math.round(g * f) << 8) | Math.round(b * f);
}

const FORCE_CUBE = /(leaves|planks|_log$|_wood$|_stem$|hyphae|stairs|slab|fence|door|mosaic|mangrove_roots|_block$|bricks?$)/;

function shapeFor(id: string): Shape {
  if (NONE.has(id)) return 'none';
  if (id === 'water' || id === 'bubble_column') return 'liquid';
  if (id === 'snow') return 'flat';
  if (id.endsWith('_wall') && !id.endsWith('wall_torch')) return 'cube';
  if (FORCE_CUBE.test(id)) return 'cube';
  if (CROSS_EXACT.has(id)) return 'cross';
  if (FLAT_WORDS.some((w) => w !== 'snow' && id.includes(w))) return 'flat';
  if (CROSS_WORDS.some((w) => id.includes(w))) return 'cross';
  return 'cube';
}

function occludesFor(id: string, shape: Shape): boolean {
  if (shape !== 'cube') return false;
  if (id === 'ice' || id === 'frosted_ice') return false;
  if (id.endsWith('_wall') && !id.endsWith('wall_torch')) return false;
  return !SEE_THROUGH_WORDS.some((w) => id.includes(w));
}

const cache = new Map<string, BlockInfo>();

export function blockInfo(name: string): BlockInfo {
  let info = cache.get(name);
  if (!info) {
    const id = short(name);
    const shape = shapeFor(id);
    info = { name, color: hex(colorFor(id)), shape, occludes: occludesFor(id, shape) };
    cache.set(name, info);
  }
  return info;
}

export function displayName(name: string): string {
  return short(name).replace(/_/g, ' ');
}

export function isAir(name: string): boolean {
  return NONE.has(short(name));
}

/** A shared name <-> numeric id table so hot loops work on numbers. */
export class BlockRegistry {
  names: string[] = [];
  private ids = new Map<string, number>();
  // Per-id lookup tables, grown as blocks are registered.
  shape = new Uint8Array(256); // 0 none,1 cube,2 cross,3 flat,4 liquid
  occludes = new Uint8Array(256);
  colorR = new Uint8Array(256);
  colorG = new Uint8Array(256);
  colorB = new Uint8Array(256);
  hidden = new Uint8Array(256);
  private hiddenNames = new Set<string>();

  constructor() {
    this.id('minecraft:air'); // id 0 is always air
  }

  id(name: string): number {
    let id = this.ids.get(name);
    if (id !== undefined) return id;
    id = this.names.length;
    this.names.push(name);
    this.ids.set(name, id);
    if (id >= this.shape.length) this.grow();
    const info = blockInfo(name);
    this.shape[id] = ['none', 'cube', 'cross', 'flat', 'liquid'].indexOf(info.shape);
    this.occludes[id] = info.occludes ? 1 : 0;
    this.colorR[id] = info.color[0];
    this.colorG[id] = info.color[1];
    this.colorB[id] = info.color[2];
    this.hidden[id] = this.hiddenNames.has(name) ? 1 : 0;
    return id;
  }

  setHidden(names: Iterable<string>): void {
    this.hiddenNames = new Set(names);
    for (let i = 0; i < this.names.length; i++) this.hidden[i] = this.hiddenNames.has(this.names[i]) ? 1 : 0;
  }

  private grow(): void {
    const n = this.shape.length * 2;
    const g = (a: Uint8Array) => { const b = new Uint8Array(n); b.set(a); return b; };
    this.shape = g(this.shape); this.occludes = g(this.occludes); this.hidden = g(this.hidden);
    this.colorR = g(this.colorR); this.colorG = g(this.colorG); this.colorB = g(this.colorB);
  }
}
