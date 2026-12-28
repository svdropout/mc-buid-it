package com.mcbuildit.edit;

import java.util.LinkedHashSet;
import java.util.Set;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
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

    /** Width (to the viewer's left), height, depth (away from them) of this box seen facing `f`. */
    public int[] relDims(Direction f) {
        return f.getAxis() == Direction.Axis.Z ? new int[] {sx, sy, sz} : new int[] {sz, sy, sx};
    }

    /**
     * The box whose lower front right corner (seen facing `f`) is `a`: it runs `w` to the left,
     * `h` up and `d` away.
     */
    public static Box fromCorner(BlockPos a, Direction f, int w, int h, int d) {
        Direction left = f.getCounterClockWise();
        int wx = left.getStepX() * (w - 1), wz = left.getStepZ() * (w - 1);
        int dx = f.getStepX() * (d - 1), dz = f.getStepZ() * (d - 1);
        int x0 = a.getX() + Math.min(0, wx) + Math.min(0, dx), x1 = a.getX() + Math.max(0, wx) + Math.max(0, dx);
        int z0 = a.getZ() + Math.min(0, wz) + Math.min(0, dz), z1 = a.getZ() + Math.max(0, wz) + Math.max(0, dz);
        return new Box(x0, a.getY(), z0, x1 - x0 + 1, h, z1 - z0 + 1);
    }

    /** The blocks at the corners, each once: 8, or fewer when the box is 1 block thick somewhere. */
    public Set<BlockPos> corners() {
        Set<BlockPos> out = new LinkedHashSet<>();
        for (int i = 0; i < 8; i++) {
            out.add(new BlockPos((i & 1) == 0 ? x : x + sx - 1, (i & 2) == 0 ? y : y + sy - 1, (i & 4) == 0 ? z : z + sz - 1));
        }
        return out;
    }

    /** The lower front right corner of this box seen facing `f`. */
    public BlockPos corner(Direction f) {
        Direction left = f.getCounterClockWise();
        int ax = left.getStepX() + f.getStepX(), az = left.getStepZ() + f.getStepZ();
        return new BlockPos(ax > 0 ? x : x + sx - 1, y, az > 0 ? z : z + sz - 1);
    }

    /**
     * Where something of world size (wsx, wsy, wsz) goes so that it starts at this box's corner
     * and grows the same way the box does (seen facing `f`).
     */
    public Box placeAtCorner(Direction f, int wsx, int wsy, int wsz) {
        boolean z = f.getAxis() == Direction.Axis.Z;
        return fromCorner(corner(f), f, z ? wsx : wsz, wsy, z ? wsz : wsx);
    }

    public String describe() {
        return sx + " × " + sy + " × " + sz;
    }
}
