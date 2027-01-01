package com.rustybuildit.ai;

import com.rustybuildit.edit.Clip;
import java.util.LinkedHashMap;
import java.util.Map;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;

/**
 * The blocks already in the selection, written out for Opus ("Update existing blocks"): one line
 * per block state with the boxes it fills, in the same coordinates a design uses, so a wall is
 * one box instead of dozens of positions. Air isn't listed. Only block states are written, never
 * chest contents or sign text.
 */
public final class ExistingBlocks {
    /** Most text sent (somewhere around 200,000 tokens): bounds what a run can cost the player. */
    public static final int MAX_CHARS = 300_000;

    private ExistingBlocks() {}

    /** Null if there are only air blocks; IllegalArgumentException (with a message) if it's too much to send. */
    public static String describe(Clip c) {
        Map<BlockState, StringBuilder> lines = new LinkedHashMap<>();
        boolean[] done = new boolean[c.sx * c.sy * c.sz];
        int chars = 0;
        for (int y = 0; y < c.sy; y++) for (int z = 0; z < c.sz; z++) for (int x = 0; x < c.sx; x++) {
            int i = c.index(x, y, z);
            BlockState s = c.state(i);
            if (done[i] || s == null || s.isAir()) continue;
            // Grow a box of this same state: east, then south, then up.
            int x2 = x, y2 = y, z2 = z;
            while (x2 + 1 < c.sx && same(c, done, s, x2 + 1, x2 + 1, y, y, z, z)) x2++;
            while (z2 + 1 < c.sz && same(c, done, s, x, x2, y, y, z2 + 1, z2 + 1)) z2++;
            while (y2 + 1 < c.sy && same(c, done, s, x, x2, y2 + 1, y2 + 1, z, z2)) y2++;
            for (int b = y; b <= y2; b++) for (int d = z; d <= z2; d++) for (int a = x; a <= x2; a++) done[c.index(a, b, d)] = true;
            StringBuilder line = lines.computeIfAbsent(s, k -> new StringBuilder(name(k)).append(':'));
            int before = line.length();
            line.append(' ').append(x).append(',').append(y).append(',').append(z);
            if (x2 > x || y2 > y || z2 > z) line.append("..").append(x2).append(',').append(y2).append(',').append(z2);
            chars += line.length() - before;
            if (chars > MAX_CHARS) {
                throw new IllegalArgumentException("There's too much detail in the selection to send to AI. Select a smaller part of the build.");
            }
        }
        return lines.isEmpty() ? null : String.join("\n", lines.values());
    }

    private static boolean same(Clip c, boolean[] done, BlockState s, int x1, int x2, int y1, int y2, int z1, int z2) {
        for (int y = y1; y <= y2; y++) for (int z = z1; z <= z2; z++) for (int x = x1; x <= x2; x++) {
            int i = c.index(x, y, z);
            if (done[i] || c.state(i) != s) return false;
        }
        return true;
    }

    /** The block's id with the properties that aren't at their default value. */
    static String name(BlockState s) {
        StringBuilder b = new StringBuilder();
        BlockState def = s.getBlock().defaultBlockState();
        for (Property<?> p : s.getProperties()) {
            // How far leaves are from a log: the game works it out, and it would split up every tree.
            if (p.getName().equals("distance") || s.getValue(p).equals(def.getValue(p))) continue;
            b.append(b.isEmpty() ? "[" : ",").append(p.getName()).append('=').append(value(s, p));
        }
        return BuiltInRegistries.BLOCK.getKey(s.getBlock()) + (b.isEmpty() ? "" : b + "]");
    }

    private static <T extends Comparable<T>> String value(BlockState s, Property<T> p) {
        return p.getName(s.getValue(p));
    }
}
