// Saved spots for the Places tab, kept in this browser, one list per world (the mod keeps a file
// per world). Worlds are told apart by name and seed, so copies of a world share their spots.

import type { Landmark } from './landmarks';
import type { Dimension } from './types';

export interface Spot {
  id: string;
  name: string;
  dim: Dimension;
  /** The block the camera was in, and which way it looked. */
  x: number; y: number; z: number;
  yaw: number; pitch: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const key = (world: { name: string; seed?: string }) => `mcb-spots:${world.seed ?? ''}:${world.name}`;

export class Spots {
  readonly list: Spot[];

  constructor(private world: { name: string; seed?: string }, private store: Store) {
    let read: unknown = null;
    try { read = JSON.parse(store.getItem(key(world)) ?? '[]'); } catch { /* starts empty */ }
    this.list = Array.isArray(read) ? read : [];
  }

  /** Saves a spot; without a name it's "Spot 1", "Spot 2"… Throws if the browser won't store it. */
  add(name: string, at: Omit<Spot, 'id' | 'name'>): Spot {
    const spot: Spot = {
      id: `spot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: name.trim() || `Spot ${this.list.length + 1}`,
      dim: at.dim, x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z), yaw: at.yaw, pitch: at.pitch,
    };
    this.write([...this.list, spot]);
    this.list.push(spot);
    return spot;
  }

  remove(id: string): void {
    const i = this.list.findIndex((s) => s.id === id);
    if (i < 0) return;
    this.write(this.list.filter((s) => s.id !== id));
    this.list.splice(i, 1);
  }

  get(id: string): Spot | undefined {
    return this.list.find((s) => s.id === id);
  }

  landmarks(): Landmark[] {
    return this.list.map((s) => ({ id: s.id, cat: 'spot', title: s.name, detail: 'Saved spot', dim: s.dim, x: s.x, y: s.y, z: s.z }));
  }

  private write(list: Spot[]): void {
    if (list.length) this.store.setItem(key(this.world), JSON.stringify(list));
    else this.store.removeItem(key(this.world));
  }
}
