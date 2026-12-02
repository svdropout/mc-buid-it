// Directions between two points, including Nether shortcuts.
// Minecraft: +X is east, -Z is north.

import { Dimension } from './world/types';

export interface Point { x: number; y: number; z: number; dim: Dimension }

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Degrees clockwise from north. */
export function bearing(dx: number, dz: number): number {
  return ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
}

export function compass(deg: number): string {
  return COMPASS[Math.round(deg / 45) % 8];
}

export function horizontalDistance(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString();
}

function leg(from: { x: number; z: number }, to: { x: number; y: number; z: number }): string {
  const d = horizontalDistance(from, to);
  if (d < 2) return `You're there (Y ${fmt(to.y)}).`;
  return `Head ${compass(bearing(to.x - from.x, to.z - from.z))} ${fmt(d)} blocks to X ${fmt(to.x)}, Z ${fmt(to.z)} (Y ${fmt(to.y)}).`;
}

/** Converts a position into another dimension's coordinates (Nether is 1/8 scale). */
export function convert(p: Point, to: Dimension): Point {
  if (p.dim === to || p.dim === 'end' || to === 'end') return { ...p, dim: to };
  const f = p.dim === 'overworld' ? 1 / 8 : 8;
  return { x: Math.floor(p.x * f), y: p.y, z: Math.floor(p.z * f), dim: to };
}

/** Plain-language steps to get from one place to another. */
export function directions(from: Point, to: Point): string[] {
  const steps: string[] = [];
  if (from.dim === to.dim) {
    steps.push(leg(from, to));
    if (from.dim === 'overworld') {
      const d = horizontalDistance(from, to);
      if (d > 1200) {
        const a = convert(from, 'nether'), b = convert(to, 'nether');
        steps.push(
          `Faster: build a Nether portal here, then in the Nether travel ${fmt(d / 8)} blocks ` +
          `from X ${fmt(a.x)}, Z ${fmt(a.z)} to X ${fmt(b.x)}, Z ${fmt(b.z)} and build a portal back.`,
        );
      }
    }
    return steps;
  }
  if (to.dim === 'end' || from.dim === 'end') {
    if (to.dim === 'end') {
      steps.push('The End is only reachable through the end portal in a stronghold.');
      if (from.dim !== 'overworld') steps.push('Go back to the Overworld first.');
      steps.push('Once there, ' + leg({ x: 0, z: 0 }, to).replace(/^Head/, 'head') + ' (from the main island at 0, 0).');
    } else {
      steps.push('Leave the End through the exit portal on the main island (or die and respawn).');
      steps.push('Then ' + leg(convert({ ...from, x: 0, z: 0 }, to.dim), to).replace(/^Head/, 'head'));
    }
    return steps;
  }
  // Overworld <-> Nether.
  const here = convert(from, to.dim);
  if (to.dim === 'nether') {
    steps.push(`Enter the Nether through a portal near you; you'll arrive around X ${fmt(here.x)}, Z ${fmt(here.z)}.`);
    steps.push(leg(here, to));
  } else {
    const there = convert(to, 'nether');
    steps.push(leg(from, { ...there, y: from.y }).replace('Head', 'In the Nether, head'));
    steps.push(`Build a portal there; it opens near X ${fmt(to.x)}, Z ${fmt(to.z)} in the Overworld.`);
  }
  return steps;
}
