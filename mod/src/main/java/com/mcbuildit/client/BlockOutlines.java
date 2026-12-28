package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mojang.blaze3d.vertex.DefaultVertexFormat;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.blaze3d.vertex.VertexFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.OptionalDouble;
import java.util.Set;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderStateShard;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;

/**
 * The Blocks tab's world side: counts the block types in the chunks around you, and outlines the
 * ones you tick, through walls, so you can find them (nearest first, up to MAX_BOXES).
 */
public final class BlockOutlines {
    /** Chunks counted around you (13 × 13 chunks, the full height). */
    public static final int COUNT_RADIUS = 6;
    /** Chunks searched for outlines (9 × 9 chunks). */
    public static final int OUTLINE_RADIUS = 4;
    public static final int MAX_BOXES = 2000;

    /** Nearest outlined blocks, and how many there were in all. */
    static List<BlockPos> boxes = List.of();
    static int found;
    private static ChunkPos lastChunk;
    private static Set<Block> lastSet = Set.of();
    private static int ticks;

    /** How many of each block type are in the loaded chunks around a position (air left out). */
    public static Map<Block, Long> count(ClientLevel level, BlockPos center) {
        Map<Block, Long> counts = new HashMap<>();
        ChunkPos c = new ChunkPos(center);
        for (int cz = c.z - COUNT_RADIUS; cz <= c.z + COUNT_RADIUS; cz++) {
            for (int cx = c.x - COUNT_RADIUS; cx <= c.x + COUNT_RADIUS; cx++) {
                if (!(level.getChunkSource().getChunk(cx, cz, ChunkStatus.FULL, false) instanceof LevelChunk chunk)) continue;
                for (LevelChunkSection s : chunk.getSections()) {
                    if (s.hasOnlyAir()) continue;
                    s.getStates().count((state, n) -> {
                        if (!state.isAir()) counts.merge(state.getBlock(), (long) n, Long::sum);
                    });
                }
            }
        }
        return counts;
    }

    /** Every tick: re-find outlined blocks when you move to another chunk, the set changes, or every 2 s. */
    public static void tick(Minecraft mc) {
        if (mc.level == null || mc.player == null || !ClientState.buildMode() || ClientBuild.outlined.isEmpty()) {
            if (!boxes.isEmpty()) boxes = List.of();
            found = 0;
            lastSet = Set.of();
            return;
        }
        ChunkPos here = mc.player.chunkPosition();
        if (++ticks % 40 == 0 || !here.equals(lastChunk) || !lastSet.equals(ClientBuild.outlined)) {
            lastChunk = here;
            lastSet = new HashSet<>(ClientBuild.outlined);
            scan(mc.level, mc.player.blockPosition(), lastSet);
        }
    }

    static void scan(ClientLevel level, BlockPos center, Set<Block> want) {
        record Hit(BlockPos pos, long d) {}
        List<Hit> hits = new ArrayList<>();
        int total = 0;
        ChunkPos c = new ChunkPos(center);
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        for (int cz = c.z - OUTLINE_RADIUS; cz <= c.z + OUTLINE_RADIUS; cz++) {
            for (int cx = c.x - OUTLINE_RADIUS; cx <= c.x + OUTLINE_RADIUS; cx++) {
                if (!(level.getChunkSource().getChunk(cx, cz, ChunkStatus.FULL, false) instanceof LevelChunk chunk)) continue;
                LevelChunkSection[] sections = chunk.getSections();
                for (int i = 0; i < sections.length; i++) {
                    LevelChunkSection s = sections[i];
                    if (s.hasOnlyAir() || !s.maybeHas(st -> want.contains(st.getBlock()))) continue;
                    int by = level.getSectionYFromSectionIndex(i) << 4;
                    for (int y = 0; y < 16; y++) {
                        for (int z = 0; z < 16; z++) {
                            for (int x = 0; x < 16; x++) {
                                BlockState st = s.getBlockState(x, y, z);
                                if (!want.contains(st.getBlock())) continue;
                                total++;
                                p.set((cx << 4) + x, by + y, (cz << 4) + z);
                                if (hits.size() < 200_000) hits.add(new Hit(p.immutable(), (long) p.distSqr(center)));
                            }
                        }
                    }
                }
            }
        }
        hits.sort((a, b) -> Long.compare(a.d, b.d));
        List<BlockPos> out = new ArrayList<>(Math.min(hits.size(), MAX_BOXES));
        for (int i = 0; i < hits.size() && i < MAX_BOXES; i++) out.add(hits.get(i).pos);
        boxes = out;
        found = total;
    }

    static void clear() {
        boxes = List.of();
        found = 0;
        lastSet = Set.of();
    }

    /** Lines drawn on top of everything (no depth test), so outlines show through walls. */
    static final RenderType XRAY_LINES = RenderType.create("mcbuildit_xray_lines", DefaultVertexFormat.POSITION_COLOR_NORMAL,
            VertexFormat.Mode.LINES, 1536, RenderType.CompositeState.builder()
                    .setShaderState(RenderStateShard.RENDERTYPE_LINES_SHADER)
                    .setLineState(new RenderStateShard.LineStateShard(OptionalDouble.of(2.0)))
                    .setLayeringState(RenderStateShard.VIEW_OFFSET_Z_LAYERING)
                    .setTransparencyState(RenderStateShard.TRANSLUCENT_TRANSPARENCY)
                    .setOutputState(RenderStateShard.ITEM_ENTITY_TARGET)
                    .setWriteMaskState(RenderStateShard.COLOR_WRITE)
                    .setDepthTestState(SelectionRenderer.THROUGH_BLOCKS)
                    .setCullState(RenderStateShard.NO_CULL)
                    .createCompositeState(false));

    static void render(RenderLevelStageEvent e) {
        if (e.getStage() != RenderLevelStageEvent.Stage.AFTER_PARTICLES || boxes.isEmpty() || !ClientState.buildMode()) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null) return;
        Vec3 cam = e.getCamera().getPosition();
        PoseStack ps = e.getPoseStack();
        ps.pushPose();
        ps.translate(-cam.x, -cam.y, -cam.z);
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        VertexConsumer lines = buffers.getBuffer(XRAY_LINES);
        Map<Block, float[]> colors = new HashMap<>();
        for (BlockPos pos : boxes) {
            BlockState st = mc.level.getBlockState(pos);
            float[] rgb = colors.computeIfAbsent(st.getBlock(), BlockOutlines::color);
            LevelRenderer.renderLineBox(ps, lines, new AABB(pos).inflate(0.004), rgb[0], rgb[1], rgb[2], 0.9f);
        }
        ps.popPose();
        buffers.endBatch(XRAY_LINES);
    }

    /** A block's outline colour: its map colour, brightened so it shows up in the dark. */
    static float[] color(Block b) {
        String id = net.minecraft.core.registries.BuiltInRegistries.BLOCK.getKey(b).getPath();
        // Ores take stone's map colour, so give the common ones their own.
        int c = id.contains("diamond") ? 0x4AEDD9 : id.contains("emerald") ? 0x17DD62 : id.contains("gold") ? 0xFCEE4B
                : id.contains("redstone") ? 0xFF2020 : id.contains("lapis") ? 0x3060FF : id.contains("copper") ? 0xE77C56
                : id.contains("iron") ? 0xD8AF93 : id.contains("coal") ? 0x808080 : id.contains("quartz") ? 0xFFFFFF
                : id.contains("ancient_debris") ? 0xA0705A : id.contains("spawner") ? 0xFF55FF
                : id.contains("chest") || id.contains("barrel") ? 0xFFAA00 : b.defaultMapColor().col;
        float r = (c >> 16 & 255) / 255f, g = (c >> 8 & 255) / 255f, bl = (c & 255) / 255f;
        float max = Math.max(r, Math.max(g, bl));
        if (max < 0.01f) return new float[] {1f, 1f, 1f};
        float k = 1f / max;
        return new float[] {r * k, g * k, bl * k};
    }

    /** The colour for a list swatch (blocks without an item, like water). */
    static int swatch(Block b) {
        return 0xFF000000 | b.defaultMapColor().col;
    }

    private BlockOutlines() {}
}
