export type Dimension = 'overworld' | 'nether' | 'end';

export const DIMENSIONS: Dimension[] = ['overworld', 'nether', 'end'];

export const DIM_FOLDER: Record<Dimension, string> = {
  overworld: 'region',
  nether: 'DIM-1/region',
  end: 'DIM1/region',
};

export const DIM_LABEL: Record<Dimension, string> = {
  overworld: 'Overworld',
  nether: 'Nether',
  end: 'The End',
};

/** Parse a dimension id like "minecraft:the_nether" or legacy ints (-1, 0, 1). */
export function parseDimension(v: unknown): Dimension {
  if (v === -1 || v === 'minecraft:the_nether' || v === 'the_nether') return 'nether';
  if (v === 1 || v === 'minecraft:the_end' || v === 'the_end') return 'end';
  return 'overworld';
}

export interface StructureFound {
  type: string; // e.g. "minecraft:fortress"
  dim: Dimension;
  x: number; y: number; z: number; // center of bounding box
  bbox?: [number, number, number, number, number, number];
  /** Notable sub-locations, e.g. a stronghold's portal room. */
  extra?: { label: string; x: number; y: number; z: number }[];
}

export interface SpawnerFound {
  dim: Dimension;
  x: number; y: number; z: number;
  mob: string; // e.g. "minecraft:zombie"
  trial: boolean;
}

export interface PlayerFound {
  name: string;
  dim: Dimension;
  x: number; y: number; z: number;
  yaw: number;
}

export interface WorldInfo {
  name: string;
  version: string;
  dataVersion: number;
  seed?: string;
  spawn: { x: number; y: number; z: number; dim: Dimension };
  players: PlayerFound[];
  /** Region files present per dimension, keyed "rx,rz". */
  regions: Record<Dimension, string[]>;
}

/** Result of scanning one region file for the map and landmarks. */
export interface RegionScan {
  dim: Dimension;
  rx: number;
  rz: number;
  /** Flat [cx, cz, cx, cz, ...] of chunks that contain terrain. */
  chunks: number[];
  structures: StructureFound[];
  spawners: SpawnerFound[];
  blockNames: string[];
  /** 512x512 RGBA top-down map image, or null if the region is empty. */
  map: Uint8ClampedArray | null;
  /** 512x512 surface heights (for showing the ground height on the map). */
  heights: Int16Array | null;
}

export interface MeshBuffers {
  positions: Float32Array;
  colors: Uint8Array;
  indices: Uint32Array;
}

export interface ChunkMesh {
  dim: Dimension;
  cx: number;
  cz: number;
  opaque: MeshBuffers | null;
  water: MeshBuffers | null;
  /** Visible-or-hidden block counts in this chunk, by block name. */
  counts: Record<string, number>;
}

/** The block under the cursor, found by casting a ray through the world. */
export interface BlockPick {
  name: string; // e.g. "minecraft:oak_log"
  props: string; // block-state properties, e.g. "axis=y"
  x: number; y: number; z: number;
  /** Normal of the face that was hit. */
  face: [number, number, number];
  distance: number;
}
