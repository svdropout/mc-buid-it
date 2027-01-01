package com.rustybuildit.edit;

import java.util.HashMap;
import java.util.Map;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.Heightmap;

/** Fill → Block and Fill → Land. */
public final class Fills {
    public enum Mode { ALL, EMPTY, SOLID }

    /** Air, water, tall grass, flowers…: things a fill may replace in "empty only" mode. */
    static boolean empty(BlockState s) {
        return s.isAir() || s.canBeReplaced();
    }

    public static int block(ServerLevel level, Box b, BlockState state, Mode mode) {
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int n = 0;
        for (int y = b.y(); y < b.y() + b.sy(); y++) {
            for (int z = b.z(); z < b.z() + b.sz(); z++) {
                for (int x = b.x(); x < b.x() + b.sx(); x++) {
                    p.set(x, y, z);
                    BlockState cur = level.getBlockState(p);
                    if (mode == Mode.EMPTY && !empty(cur)) continue;
                    if (mode == Mode.SOLID && empty(cur)) continue;
                    if (cur == state) continue;
                    Clip.setBlock(level, p, state, Block.UPDATE_CLIENTS);
                    n++;
                }
            }
        }
        return n;
    }

    /** Ground materials, as on the website: the top layer, the next three, and everything deeper. */
    public enum Ground {
        AUTO("Match surroundings", null, null, null),
        GRASS("Grass and dirt", Blocks.GRASS_BLOCK, Blocks.DIRT, Blocks.STONE),
        SAND("Sand", Blocks.SAND, Blocks.SAND, Blocks.SANDSTONE),
        RED_SAND("Red sand", Blocks.RED_SAND, Blocks.RED_SAND, Blocks.RED_SANDSTONE),
        SNOW("Snow", Blocks.SNOW_BLOCK, Blocks.DIRT, Blocks.STONE),
        GRAVEL("Gravel", Blocks.GRAVEL, Blocks.GRAVEL, Blocks.STONE),
        STONE("Stone", Blocks.STONE, Blocks.STONE, Blocks.STONE),
        NETHER("Netherrack", Blocks.NETHERRACK, Blocks.NETHERRACK, Blocks.NETHERRACK),
        END("End stone", Blocks.END_STONE, Blocks.END_STONE, Blocks.END_STONE);

        public final String label;
        final Block top, sub, base;

        Ground(String label, Block top, Block sub, Block base) {
            this.label = label;
            this.top = top;
            this.sub = sub;
            this.base = base;
        }

        public static Ground byName(String n) {
            for (Ground g : values()) if (g.name().equalsIgnoreCase(n)) return g;
            return AUTO;
        }
    }

    /**
     * Fill → Land. With `hills` it generates terrain: a rolling surface that meets the ground
     * around the selection at its edges, with ground below it and nothing above it (blocks above
     * the surface are cleared unless `onlyEmpty`). Without, the whole selection becomes ground,
     * as on the website. Either way: the top material where the ground meets open air, three
     * layers of subsoil below, then rock (deepslate below Y 0 in the Overworld).
     */
    public static int land(ServerLevel level, Box b, Ground ground, boolean hills, boolean onlyEmpty) {
        if (ground == Ground.AUTO) ground = guessGround(level, b);
        boolean overworld = level.dimension() == net.minecraft.world.level.Level.OVERWORLD;
        int[] surface = hills ? hillSurface(level, b) : null;
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int n = 0;
        for (int z = 0; z < b.sz(); z++) {
            for (int x = 0; x < b.sx(); x++) {
                int wx = b.x() + x, wz = b.z() + z;
                int top = surface == null ? b.sy() : surface[z * b.sx() + x]; // layers of ground
                // Covered by something solid just above: no grass or sand on top.
                int depth = top == b.sy() && !empty(level.getBlockState(p.set(wx, b.y() + b.sy(), wz))) ? 99 : 0;
                for (int y = b.sy() - 1; y >= 0; y--) {
                    int wy = b.y() + y;
                    BlockState cur = level.getBlockState(p.set(wx, wy, wz));
                    boolean may = !onlyEmpty || empty(cur);
                    BlockState want;
                    if (y >= top) {
                        // Above the hills' surface: open air.
                        if (!may || empty(cur)) {
                            depth = empty(cur) ? 0 : depth + 1;
                            continue;
                        }
                        want = Blocks.AIR.defaultBlockState();
                        depth = 0;
                    } else {
                        boolean solid = may || !empty(cur);
                        depth = solid ? depth + 1 : 0;
                        if (!may) continue;
                        Block bl = depth <= 1 ? ground.top : depth <= 4 ? ground.sub : ground.base;
                        if (bl == Blocks.STONE && overworld && wy < 0) bl = Blocks.DEEPSLATE;
                        want = bl.defaultBlockState();
                    }
                    if (cur == want) continue;
                    Clip.setBlock(level, p, want, Block.UPDATE_CLIENTS);
                    n++;
                }
            }
        }
        return n;
    }

    /**
     * Layers of ground per column (1..sy): smooth random hills, pulled at the edges toward the
     * height of the ground just outside the selection so they join it.
     */
    static int[] hillSurface(ServerLevel level, Box b) {
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        return hillSurface(level.getSeed(), b, (x, z, fallback) -> groundAt(level, p, x, z, b.y(), b.sy(), fallback));
    }

    /** Height of the ground at a column outside the selection, in layers above its floor; `fallback` if unknown. */
    public interface Edge {
        double at(int x, int z, double fallback);
    }

    /** The same hills as the website's (web/src/build/hills.ts): shared/tests/build-tools.json checks both. */
    public static int[] hillSurface(long worldSeed, Box b, Edge edges) {
        int sx = b.sx(), sz = b.sz(), sy = b.sy();
        long seed = worldSeed ^ (b.x() * 341873128712L) ^ (b.z() * 132897987541L) ^ b.y();
        double[] h = new double[sx * sz];
        double lo = sy * 0.3, hi = sy * 0.85;
        for (int z = 0; z < sz; z++) {
            for (int x = 0; x < sx; x++) {
                double v = 0.65 * valueNoise(seed, (b.x() + x) / 11.0, (b.z() + z) / 11.0)
                        + 0.35 * valueNoise(seed + 7, (b.x() + x) / 5.0, (b.z() + z) / 5.0);
                h[z * sx + x] = lo + (hi - lo) * v;
            }
        }
        // Edges: blend toward the neighbouring ground over 5 blocks.
        int[] out = new int[sx * sz];
        int blend = 5;
        for (int z = 0; z < sz; z++) {
            for (int x = 0; x < sx; x++) {
                int d = Math.min(Math.min(x, sx - 1 - x), Math.min(z, sz - 1 - z));
                double v = h[z * sx + x];
                if (d < blend) {
                    // The nearest column just outside the selection.
                    int ox = x, oz = z;
                    int dl = x, dr = sx - 1 - x, dn = z, ds = sz - 1 - z;
                    int m = Math.min(Math.min(dl, dr), Math.min(dn, ds));
                    if (m == dl) ox = -1; else if (m == dr) ox = sx; else if (m == dn) oz = -1; else oz = sz;
                    double edge = edges.at(b.x() + ox, b.z() + oz, v);
                    double t = (d + 1.0) / (blend + 1.0);
                    t = t * t * (3 - 2 * t);
                    v = edge + (v - edge) * t;
                }
                out[z * sx + x] = Math.max(1, Math.min(sy, (int) Math.round(v)));
            }
        }
        return out;
    }

    /** Height of the ground at a column, as layers above the selection's floor (clamped to 0..sy). */
    private static double groundAt(ServerLevel level, BlockPos.MutableBlockPos p, int x, int z, int floor, int sy, double fallback) {
        if (!level.hasChunkAt(p.set(x, floor, z))) return fallback;
        // Walk down from the top of the selection (anything higher counts as full height anyway):
        // the first solid block that isn't a plant or tree is the ground.
        for (int y = floor + sy - 1; y >= floor; y--) {
            BlockState s = level.getBlockState(p.set(x, y, z));
            if (!empty(s) && !s.is(net.minecraft.tags.BlockTags.LEAVES) && !s.is(net.minecraft.tags.BlockTags.LOGS)) {
                return Math.max(0, Math.min(sy, y + 1 - floor));
            }
        }
        return 0;
    }

    /** Smooth value noise in 0..1. */
    private static double valueNoise(long seed, double x, double z) {
        int x0 = (int) Math.floor(x), z0 = (int) Math.floor(z);
        double fx = x - x0, fz = z - z0;
        fx = fx * fx * (3 - 2 * fx);
        fz = fz * fz * (3 - 2 * fz);
        double a = hash(seed, x0, z0), c = hash(seed, x0 + 1, z0), d = hash(seed, x0, z0 + 1), e = hash(seed, x0 + 1, z0 + 1);
        return (a + (c - a) * fx) * (1 - fz) + (d + (e - d) * fx) * fz;
    }

    private static double hash(long seed, int x, int z) {
        long h = seed + x * 0x9E3779B97F4A7C15L + z * 0xC2B2AE3D27D4EB4FL;
        h = (h ^ (h >>> 30)) * 0xBF58476D1CE4E5B9L;
        h = (h ^ (h >>> 27)) * 0x94D049BB133111EBL;
        h ^= h >>> 31;
        return (h >>> 11) * 0x1.0p-53;
    }

    /** Picks the ground from the most common surface blocks around the selection (the website's guessLand). */
    static Ground guessGround(ServerLevel level, Box b) {
        if (level.dimension() == net.minecraft.world.level.Level.NETHER) return Ground.NETHER;
        if (level.dimension() == net.minecraft.world.level.Level.END) return Ground.END;
        Map<Ground, Integer> counts = new HashMap<>();
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int r = 4;
        for (int z = b.z() - r; z < b.z() + b.sz() + r; z++) {
            for (int x = b.x() - r; x < b.x() + b.sx() + r; x++) {
                boolean inside = x >= b.x() && x < b.x() + b.sx() && z >= b.z() && z < b.z() + b.sz();
                if (inside || !level.hasChunkAt(p.set(x, 0, z))) continue;
                int h = level.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES, x, z);
                String id = net.minecraft.core.registries.BuiltInRegistries.BLOCK.getKey(level.getBlockState(p.set(x, h - 1, z)).getBlock()).getPath();
                Ground g = id.matches("grass_block|dirt|podzol|mycelium|coarse_dirt|rooted_dirt|moss_block|mud") ? Ground.GRASS
                        : id.equals("sand") || id.equals("sandstone") ? Ground.SAND
                        : id.equals("red_sand") || id.equals("red_sandstone") || id.contains("terracotta") ? Ground.RED_SAND
                        : id.contains("snow") || id.contains("ice") ? Ground.SNOW
                        : id.equals("gravel") ? Ground.GRAVEL
                        : id.matches(".*(stone|deepslate|granite|diorite|andesite|tuff|calcite).*") ? Ground.STONE
                        : null;
                if (g != null) counts.merge(g, 1, Integer::sum);
            }
        }
        return counts.entrySet().stream().max(Map.Entry.comparingByValue()).map(Map.Entry::getKey).orElse(Ground.GRASS);
    }

    private Fills() {}
}
