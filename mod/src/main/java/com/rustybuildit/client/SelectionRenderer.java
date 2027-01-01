package com.rustybuildit.client;

import com.rustybuildit.ClientState;
import com.rustybuildit.edit.Box;
import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.DefaultVertexFormat;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.blaze3d.vertex.VertexFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.OptionalDouble;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderStateShard;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.core.BlockPos;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;

/**
 * Draws Build mode outlines in the world: the block you'd click (its colours inverted under a
 * see-through white) and the selection, both with a heavy white outline, and where Transform, Paste or the Library would put blocks (blue /
 * gold). Lines are heavier than vanilla's and sit on a faint dark edge, so they show on light
 * blocks (snow, quartz, sky) as well as dark ones. The anchor (the clicked corner) is tinted
 * yellow and the selection's other corners cyan; those tints show faintly through blocks too.
 */
public final class SelectionRenderer {
    /** Line width as a multiple of vanilla's (which grows with the window). */
    static final float WEIGHT = 1.8f;
    /** The selection's own outline is heavier still. */
    static final float SELECTION_WEIGHT = 2.8f;
    /** The dark edge is this many pixels wider than the line on top of it. */
    static final float EDGE_EXTRA = 2.5f;

    /** A line width that follows the window size like vanilla's, times `scale`, plus `extra`. */
    private static final class ScaledLine extends RenderStateShard.LineStateShard {
        private final float scale, extra;

        ScaledLine(float scale, float extra) {
            super(OptionalDouble.empty());
            this.scale = scale;
            this.extra = extra;
        }

        @Override
        public void setupRenderState() {
            var window = Minecraft.getInstance().getWindow();
            RenderSystem.lineWidth(Math.max(2.5f, window.getWidth() / 1920f * 2.5f) * scale + extra);
        }
    }

    private static RenderType lines(String name, float scale, float extra, boolean writeDepth) {
        return RenderType.create(name, DefaultVertexFormat.POSITION_COLOR_NORMAL, VertexFormat.Mode.LINES, 1536,
                RenderType.CompositeState.builder()
                        .setShaderState(RenderStateShard.RENDERTYPE_LINES_SHADER)
                        .setLineState(new ScaledLine(scale, extra))
                        .setLayeringState(RenderStateShard.VIEW_OFFSET_Z_LAYERING)
                        .setTransparencyState(RenderStateShard.TRANSLUCENT_TRANSPARENCY)
                        .setOutputState(RenderStateShard.ITEM_ENTITY_TARGET)
                        .setWriteMaskState(writeDepth ? RenderStateShard.COLOR_DEPTH_WRITE : RenderStateShard.COLOR_WRITE)
                        .setCullState(RenderStateShard.NO_CULL)
                        .createCompositeState(false));
    }

    /** The faint dark edge, drawn first; it doesn't write depth so the line on top isn't hidden by it. */
    static final RenderType EDGE = lines("rustybuildit_outline_edge", WEIGHT, EDGE_EXTRA, false);
    static final RenderType LINE = lines("rustybuildit_outline", WEIGHT, 0, true);

    static final RenderType SELECTION_EDGE = lines("rustybuildit_selection_edge", SELECTION_WEIGHT, EDGE_EXTRA, false);
    static final RenderType SELECTION_LINE = lines("rustybuildit_selection", SELECTION_WEIGHT, 0, true);

    /**
     * Draws through blocks. Vanilla's NO_DEPTH_TEST only leaves the depth test as the last thing drawn
     * left it (particles leave it on), so this turns it off.
     */
    static final RenderStateShard.DepthTestStateShard THROUGH_BLOCKS = new RenderStateShard.DepthTestStateShard("through_blocks", 519) {
        @Override
        public void setupRenderState() {
            RenderSystem.disableDepthTest();
        }
    };

    /** See-through faces. They never write depth, so nothing behind them disappears. */
    private static RenderType faces(String name, RenderStateShard.DepthTestStateShard depth) {
        return RenderType.create(name, DefaultVertexFormat.POSITION_COLOR, VertexFormat.Mode.TRIANGLE_STRIP, 1536,
                RenderType.CompositeState.builder()
                        .setShaderState(RenderStateShard.POSITION_COLOR_SHADER)
                        .setLayeringState(RenderStateShard.VIEW_OFFSET_Z_LAYERING)
                        .setTransparencyState(RenderStateShard.TRANSLUCENT_TRANSPARENCY)
                        .setOutputState(RenderStateShard.ITEM_ENTITY_TARGET)
                        .setWriteMaskState(RenderStateShard.COLOR_WRITE)
                        .setDepthTestState(depth)
                        .setCullState(RenderStateShard.NO_CULL)
                        .createCompositeState(false));
    }

    static final RenderType FACES = faces("rustybuildit_faces", RenderStateShard.LEQUAL_DEPTH_TEST);
    static final RenderType FACES_THROUGH = faces("rustybuildit_faces_through", THROUGH_BLOCKS);

    /**
     * Turns what's already drawn into its negative (white drawn as 1 - what's there), so it stands out
     * on dark and light blocks alike. A blend rather than a real XOR, which shader packs would ignore.
     */
    private static final RenderStateShard.TransparencyStateShard INVERT = new RenderStateShard.TransparencyStateShard("rustybuildit_invert",
            () -> {
                RenderSystem.enableBlend();
                RenderSystem.blendFuncSeparate(GlStateManager.SourceFactor.ONE_MINUS_DST_COLOR, GlStateManager.DestFactor.ZERO,
                        GlStateManager.SourceFactor.ZERO, GlStateManager.DestFactor.ONE);
            },
            () -> {
                RenderSystem.disableBlend();
                RenderSystem.defaultBlendFunc();
            });

    /** The world's own picture: Fabulous graphics draws see-through things apart, with nothing there to invert. */
    private static final RenderStateShard.OutputStateShard WORLD = new RenderStateShard.OutputStateShard("rustybuildit_world",
            () -> {
                if (Minecraft.useShaderTransparency()) Minecraft.getInstance().getMainRenderTarget().bindWrite(false);
            }, () -> {});

    /** Only the sides facing you: inverting a near and a far side would cancel out (glass, plants). */
    private static RenderType target(String name, RenderStateShard.TransparencyStateShard blend) {
        return RenderType.create(name, DefaultVertexFormat.POSITION_COLOR, VertexFormat.Mode.QUADS, 1536,
                RenderType.CompositeState.builder()
                        .setShaderState(RenderStateShard.POSITION_COLOR_SHADER)
                        .setLayeringState(RenderStateShard.VIEW_OFFSET_Z_LAYERING)
                        .setTransparencyState(blend)
                        .setOutputState(WORLD)
                        .setWriteMaskState(RenderStateShard.COLOR_WRITE)
                        .setCullState(RenderStateShard.CULL)
                        .createCompositeState(false));
    }

    static final RenderType TARGET_INVERT = target("rustybuildit_target_invert", INVERT);
    static final RenderType TARGET_WHITE = target("rustybuildit_target_white", RenderStateShard.TRANSLUCENT_TRANSPARENCY);
    /** How much white goes over the inverted block. */
    static final float TARGET_WHITE_ALPHA = 0.25f;

    /**
     * The target's sides are drawn from the third block out. Any closer (or with your head in it,
     * flying underground) they'd fill the screen and flash as you move, so it's only outlined.
     */
    static final double TARGET_FACES_FROM = 2;

    /** Whether there are at least TARGET_FACES_FROM blocks between the eye and the target. */
    public static boolean targetFaces(Vec3 eye, BlockPos target) {
        return new AABB(target).distanceToSqr(eye) >= TARGET_FACES_FROM * TARGET_FACES_FROM;
    }

    private record Outline(AABB box, float r, float g, float b, float a) {}

    /** A tinted block: `a` where it's in view, `through` where something is in front of it. */
    private record Tint(AABB box, float r, float g, float b, float a, float through) {}

    private static void drawLines(PoseStack ps, MultiBufferSource.BufferSource buffers, List<Outline> out, RenderType edge, RenderType line) {
        if (out.isEmpty()) return;
        VertexConsumer e = buffers.getBuffer(edge);
        for (Outline o : out) LevelRenderer.renderLineBox(ps, e, o.box(), 0.05f, 0.05f, 0.05f, 0.45f * o.a());
        buffers.endBatch(edge);
        VertexConsumer l = buffers.getBuffer(line);
        for (Outline o : out) LevelRenderer.renderLineBox(ps, l, o.box(), o.r(), o.g(), o.b(), o.a());
        buffers.endBatch(line);
    }

    private static void drawFaces(PoseStack ps, MultiBufferSource.BufferSource buffers, List<Tint> tints, boolean through) {
        if (tints.isEmpty()) return;
        RenderType type = through ? FACES_THROUGH : FACES;
        VertexConsumer v = buffers.getBuffer(type);
        for (Tint t : tints) {
            AABB b = t.box();
            LevelRenderer.addChainedFilledBoxVertices(ps, v, b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ,
                    t.r(), t.g(), t.b(), through ? t.through() : t.a());
        }
        buffers.endBatch(type);
    }

    private static void drawTarget(PoseStack ps, MultiBufferSource.BufferSource buffers, AABB b) {
        quads(ps, buffers.getBuffer(TARGET_INVERT), b, 1f);
        buffers.endBatch(TARGET_INVERT);
        quads(ps, buffers.getBuffer(TARGET_WHITE), b, TARGET_WHITE_ALPHA);
        buffers.endBatch(TARGET_WHITE);
    }

    /** A white box, each side counter-clockwise seen from outside. */
    private static void quads(PoseStack ps, VertexConsumer v, AABB b, float a) {
        PoseStack.Pose p = ps.last();
        float x0 = (float) b.minX, y0 = (float) b.minY, z0 = (float) b.minZ;
        float x1 = (float) b.maxX, y1 = (float) b.maxY, z1 = (float) b.maxZ;
        float[] c = {
            x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, // down
            x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0, // up
            x0, y0, z0, x0, y1, z0, x1, y1, z0, x1, y0, z0, // north
            x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, // south
            x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, // west
            x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1, // east
        };
        for (int i = 0; i < c.length; i += 3) v.addVertex(p, c[i], c[i + 1], c[i + 2]).setColor(1f, 1f, 1f, a);
    }

    static void render(RenderLevelStageEvent e) {
        if (e.getStage() != RenderLevelStageEvent.Stage.AFTER_PARTICLES || !ClientState.buildMode()) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null) return;

        List<Outline> out = new ArrayList<>(), selection = new ArrayList<>();
        List<Tint> tints = new ArrayList<>();
        Vec3 cam = e.getCamera().getPosition();
        AABB target = null;
        BuildInput.drawnTan = 1 / e.getProjectionMatrix().m11();
        if (mc.screen == null || mc.screen instanceof BuildScreen) {
            // The block you'd pick as the corner: under the crosshair or, beside the panel, the mouse.
            BlockHitResult hit = mc.screen instanceof BuildScreen s ? s.target() : BuildInput.crosshairHit(mc);
            if (hit != null) {
                AABB box = new AABB(hit.getBlockPos()).inflate(0.005);
                selection.add(new Outline(box, 1f, 1f, 1f, 1f));
                if (targetFaces(cam, hit.getBlockPos())) target = box;
            }
        }
        Box sel = ClientBuild.selection;
        if (sel != null) {
            selection.add(new Outline(sel.aabb().inflate(0.01), 1f, 1f, 1f, 1f));
            // The anchor: the clicked corner (lower front right), which stays put while resizing.
            // Just outside the block, or a solid block would hide it.
            BlockPos anchor = ClientBuild.anchorOf(sel, ClientBuild.facing);
            AABB a = new AABB(anchor).inflate(0.02);
            for (BlockPos c : sel.corners()) {
                if (!c.equals(anchor)) tints.add(new Tint(new AABB(c).inflate(0.015), 0.1f, 0.9f, 1f, 0.3f, 0.1f));
            }
            tints.add(new Tint(a, 1f, 0.85f, 0.1f, 0.4f, 0.16f));
            out.add(new Outline(a, 1f, 0.85f, 0.2f, 1f));
        }

        boolean panel = mc.screen instanceof BuildScreen;
        if (panel && ClientBuild.libraryOpen) {
            Box p = ClientBuild.libraryPreview();
            if (p != null) out.add(new Outline(p.aabb().inflate(0.03), 1f, 0.8f, 0.2f, 1f));
        } else if (ClientBuild.section == ClientBuild.Section.TRANSFORM && panel) {
            Box t = ClientBuild.transformPreview();
            if (t != null && !t.equals(sel)) out.add(new Outline(t.aabb().inflate(0.03), 0.35f, 0.65f, 1f, 1f));
        } else if (ClientBuild.section == ClientBuild.Section.SELECT && panel) {
            Box p = ClientBuild.pastePreview();
            if (p != null && !p.equals(sel)) out.add(new Outline(p.aabb().inflate(0.03), 1f, 0.8f, 0.2f, 1f));
        }
        if (out.isEmpty() && selection.isEmpty()) return;

        PoseStack ps = e.getPoseStack();
        ps.pushPose();
        ps.translate(-cam.x, -cam.y, -cam.z);
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        // Before the tints, so the anchor stays yellow and the corners cyan when you aim at them.
        if (target != null) drawTarget(ps, buffers, target);
        drawFaces(ps, buffers, tints, true);
        drawFaces(ps, buffers, tints, false);
        drawLines(ps, buffers, selection, SELECTION_EDGE, SELECTION_LINE);
        drawLines(ps, buffers, out, EDGE, LINE);
        ps.popPose();
    }

    private SelectionRenderer() {}
}
