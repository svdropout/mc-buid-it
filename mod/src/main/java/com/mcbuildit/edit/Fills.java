package com.mcbuildit.edit;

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

    /**
     * Natural ground: the top material (grass, sand, snow…) where the column meets the sky, three
     * layers of dirt (or the sand/gravel itself) below it, then stone (deepslate below Y 0).
     */
    public static int land(ServerLevel level, Box b, boolean onlyEmpty, boolean matchSurroundings) {
        BlockState top = Blocks.GRASS_BLOCK.defaultBlockState();
        if (matchSurroundings) top = surroundingTop(level, b, top);
        BlockState sub = top.is(Blocks.SAND) || top.is(Blocks.RED_SAND) || top.is(Blocks.GRAVEL) || top.is(Blocks.STONE)
                ? top : Blocks.DIRT.defaultBlockState();

        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int n = 0;
        for (int z = b.z(); z < b.z() + b.sz(); z++) {
            for (int x = b.x(); x < b.x() + b.sx(); x++) {
                // Solid blocks directly above the box mean this column is under cover (a cave
                // ceiling, a hill): no grass on top.
                int depth = 0;
                for (int y = b.y() + b.sy(); y < b.y() + b.sy() + 4; y++) {
                    if (empty(level.getBlockState(p.set(x, y, z)))) break;
                    depth++;
                }
                for (int y = b.y() + b.sy() - 1; y >= b.y(); y--) {
                    BlockState cur = level.getBlockState(p.set(x, y, z));
                    boolean fill = !onlyEmpty || empty(cur);
                    if (!fill) {
                        depth++;
                        continue;
                    }
                    depth++;
                    BlockState s = depth == 1 ? top
                            : depth <= 4 ? sub
                            : y < 0 ? Blocks.DEEPSLATE.defaultBlockState() : Blocks.STONE.defaultBlockState();
                    if (cur == s) continue;
                    Clip.setBlock(level, p, s, Block.UPDATE_CLIENTS);
                    n++;
                }
            }
        }
        return n;
    }

    /** The most common surface block in a ring around the box. */
    static BlockState surroundingTop(ServerLevel level, Box b, BlockState fallback) {
        Map<BlockState, Integer> counts = new HashMap<>();
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        int r = 4;
        for (int z = b.z() - r; z < b.z() + b.sz() + r; z++) {
            for (int x = b.x() - r; x < b.x() + b.sx() + r; x++) {
                boolean inside = x >= b.x() && x < b.x() + b.sx() && z >= b.z() && z < b.z() + b.sz();
                if (inside || !level.hasChunkAt(p.set(x, 0, z))) continue;
                int h = level.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES, x, z);
                BlockState s = level.getBlockState(p.set(x, h - 1, z));
                if (s.is(Blocks.GRASS_BLOCK) || s.is(Blocks.PODZOL) || s.is(Blocks.MYCELIUM) || s.is(Blocks.SAND)
                        || s.is(Blocks.RED_SAND) || s.is(Blocks.SNOW_BLOCK) || s.is(Blocks.GRAVEL) || s.is(Blocks.DIRT)
                        || s.is(Blocks.COARSE_DIRT) || s.is(Blocks.MUD) || s.is(Blocks.STONE)) {
                    counts.merge(s.getBlock().defaultBlockState(), 1, Integer::sum);
                }
            }
        }
        return counts.entrySet().stream().max(Map.Entry.comparingByValue()).map(Map.Entry::getKey).orElse(fallback);
    }

    private Fills() {}
}
