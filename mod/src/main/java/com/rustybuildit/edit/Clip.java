package com.rustybuildit.edit;

import java.util.HashMap;
import java.util.Map;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.Clearable;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/**
 * A copied box of block states (plus block entity data such as chest contents and sign text).
 * A null state is a gap: that block is left as it is when the clip is placed (AI designs only
 * touch some of their area; the website's library stores those the same way).
 */
public final class Clip {
    public final int sx, sy, sz;
    final BlockState[] states;
    final Map<Integer, CompoundTag> blockEntities;

    public Clip(int sx, int sy, int sz, BlockState[] states, Map<Integer, CompoundTag> blockEntities) {
        this.sx = sx;
        this.sy = sy;
        this.sz = sz;
        this.states = states;
        this.blockEntities = blockEntities;
    }

    public BlockState state(int i) {
        return states[i];
    }

    /** Block entity data by index (see index()). */
    public Map<Integer, CompoundTag> blockEntities() {
        return blockEntities;
    }

    /**
     * Drops the empty (air) layers around the blocks; air inside is kept. Null if it's all air.
     * `offset` gets the minimum corner of what's kept.
     */
    public Clip crop(int[] offset) {
        int x0 = sx, y0 = sy, z0 = sz, x1 = -1, y1 = -1, z1 = -1;
        int i = 0;
        for (int y = 0; y < sy; y++) for (int z = 0; z < sz; z++) for (int x = 0; x < sx; x++, i++) {
            if (states[i] == null || states[i].isAir()) continue;
            x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
            x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
        }
        if (x1 < 0) return null;
        int nsx = x1 - x0 + 1, nsy = y1 - y0 + 1, nsz = z1 - z0 + 1;
        BlockState[] out = new BlockState[nsx * nsy * nsz];
        Map<Integer, CompoundTag> bes = new HashMap<>();
        int j = 0;
        for (int y = y0; y <= y1; y++) for (int z = z0; z <= z1; z++) for (int x = x0; x <= x1; x++, j++) {
            int k = index(x, y, z);
            out[j] = states[k];
            CompoundTag t = blockEntities.get(k);
            if (t != null) bes.put(j, t);
        }
        if (offset != null) { offset[0] = x0; offset[1] = y0; offset[2] = z0; }
        return new Clip(nsx, nsy, nsz, out, bes);
    }

    public int index(int x, int y, int z) {
        return (y * sz + z) * sx + x;
    }

    public long volume() {
        return (long) sx * sy * sz;
    }

    /** Blocks that aren't air. */
    public int count() {
        int n = 0;
        for (BlockState s : states) if (s != null && !s.isAir()) n++;
        return n;
    }

    public static Clip read(ServerLevel level, Box b) {
        HolderLookup.Provider reg = level.registryAccess();
        BlockState[] states = new BlockState[(int) b.volume()];
        Map<Integer, CompoundTag> bes = new HashMap<>();
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int i = 0;
        for (int y = 0; y < b.sy(); y++) {
            for (int z = 0; z < b.sz(); z++) {
                for (int x = 0; x < b.sx(); x++, i++) {
                    p.set(b.x() + x, b.y() + y, b.z() + z);
                    states[i] = level.getBlockState(p);
                    if (states[i].hasBlockEntity()) {
                        BlockEntity be = level.getBlockEntity(p);
                        if (be != null) bes.put(i, be.saveWithoutMetadata(reg));
                    }
                }
            }
        }
        return new Clip(b.sx(), b.sy(), b.sz(), states, bes);
    }

    /** Writes this clip with its minimum corner at (ox, oy, oz). Exact states: no shape updates. */
    public void write(ServerLevel level, int ox, int oy, int oz, boolean skipAir) {
        HolderLookup.Provider reg = level.registryAccess();
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int i = 0;
        for (int y = 0; y < sy; y++) {
            for (int z = 0; z < sz; z++) {
                for (int x = 0; x < sx; x++, i++) {
                    BlockState s = states[i];
                    if (s == null || skipAir && s.isAir()) continue;
                    p.set(ox + x, oy + y, oz + z);
                    setBlock(level, p, s, Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE);
                    CompoundTag tag = blockEntities.get(i);
                    if (tag != null) {
                        BlockEntity be = level.getBlockEntity(p);
                        if (be != null) {
                            be.loadWithComponents(tag, reg);
                            be.setChanged();
                        }
                    }
                }
            }
        }
    }

    /** Sets a block without dropping the old one's contents (like /fill and /clone). */
    static void setBlock(ServerLevel level, BlockPos p, BlockState s, int flags) {
        BlockEntity old = level.getBlockEntity(p);
        if (old != null) Clearable.tryClear(old);
        level.setBlock(p, s, flags);
    }

    /**
     * Flips (east–west = x, north–south = z) and then turns clockwise by 90° × turns, seen from
     * above. Stairs, doors, logs and other oriented blocks are turned to match.
     */
    public Clip transform(int turns, boolean flipX, boolean flipZ) {
        turns = Math.floorMod(turns, 4);
        if (turns == 0 && !flipX && !flipZ) return this;
        int nsx = turns % 2 == 0 ? sx : sz, nsz = turns % 2 == 0 ? sz : sx;
        Rotation rot = Rotation.values()[turns]; // NONE, CLOCKWISE_90, CLOCKWISE_180, COUNTERCLOCKWISE_90
        BlockState[] out = new BlockState[states.length];
        Map<Integer, CompoundTag> bes = new HashMap<>();
        int i = 0;
        for (int y = 0; y < sy; y++) {
            for (int z = 0; z < sz; z++) {
                for (int x = 0; x < sx; x++, i++) {
                    int fx = flipX ? sx - 1 - x : x, fz = flipZ ? sz - 1 - z : z;
                    int rx, rz;
                    switch (turns) {
                        case 1 -> { rx = sz - 1 - fz; rz = fx; }
                        case 2 -> { rx = sx - 1 - fx; rz = sz - 1 - fz; }
                        case 3 -> { rx = fz; rz = sx - 1 - fx; }
                        default -> { rx = fx; rz = fz; }
                    }
                    BlockState s = states[i];
                    if (s != null) {
                        if (flipX) s = s.mirror(Mirror.FRONT_BACK);
                        if (flipZ) s = s.mirror(Mirror.LEFT_RIGHT);
                        s = s.rotate(rot);
                    }
                    int j = (y * nsz + rz) * nsx + rx;
                    out[j] = s;
                    CompoundTag tag = blockEntities.get(i);
                    if (tag != null) bes.put(j, tag.copy());
                }
            }
        }
        return new Clip(nsx, sy, nsz, out, bes);
    }

    public static Clip filled(Box b, BlockState s) {
        BlockState[] states = new BlockState[(int) b.volume()];
        java.util.Arrays.fill(states, s);
        return new Clip(b.sx(), b.sy(), b.sz(), states, new HashMap<>());
    }

    public CompoundTag info() {
        CompoundTag t = new CompoundTag();
        t.putIntArray("size", new int[] {sx, sy, sz});
        t.putInt("count", count());
        return t;
    }
}
