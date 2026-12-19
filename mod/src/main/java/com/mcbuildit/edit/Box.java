package com.mcbuildit.edit;

import net.minecraft.nbt.CompoundTag;
import net.minecraft.world.phys.AABB;

/** A box of blocks: its minimum corner and its size. */
public record Box(int x, int y, int z, int sx, int sy, int sz) {
    /** The most blocks one edit may touch. */
    public static final long MAX_VOLUME = 2_000_000;
    public static final int MAX_SIDE = 512;

    public Box {
        sx = Math.max(1, Math.min(MAX_SIDE, sx));
        sy = Math.max(1, Math.min(MAX_SIDE, sy));
        sz = Math.max(1, Math.min(MAX_SIDE, sz));
    }

    public long volume() {
        return (long) sx * sy * sz;
    }

    public Box moved(int dx, int dy, int dz) {
        return new Box(x + dx, y + dy, z + dz, sx, sy, sz);
    }

    public Box union(Box o) {
        int x0 = Math.min(x, o.x), y0 = Math.min(y, o.y), z0 = Math.min(z, o.z);
        int x1 = Math.max(x + sx, o.x + o.sx), y1 = Math.max(y + sy, o.y + o.sy), z1 = Math.max(z + sz, o.z + o.sz);
        return new Box(x0, y0, z0, x1 - x0, y1 - y0, z1 - z0);
    }

    public AABB aabb() {
        return new AABB(x, y, z, x + sx, y + sy, z + sz);
    }

    public CompoundTag save() {
        CompoundTag t = new CompoundTag();
        t.putIntArray("box", new int[] {x, y, z, sx, sy, sz});
        return t;
    }

    public static Box load(CompoundTag t, String key) {
        if (!t.contains(key)) return null;
        int[] a = t.getCompound(key).getIntArray("box");
        return a.length == 6 ? new Box(a[0], a[1], a[2], a[3], a[4], a[5]) : null;
    }

    public String describe() {
        return sx + " × " + sy + " × " + sz;
    }
}
