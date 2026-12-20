package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mcbuildit.edit.Box;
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
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;

/**
 * Draws Build mode outlines in the world: the block you'd click and the selection (white), the
 * clicked corner (yellow), and where Transform, Paste or the Library would put blocks (blue /
 * gold). Lines are heavier than vanilla's and sit on a faint dark edge, so they show on light
 * blocks (snow, quartz, sky) as well as dark ones.
 */
public final class SelectionRenderer {
    /** Line width as a multiple of vanilla's (which grows with the window). */
    static final float WEIGHT = 1.8f;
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
    static final RenderType EDGE = lines("mcbuildit_outline_edge", WEIGHT, EDGE_EXTRA, false);
    static final RenderType LINE = lines("mcbuildit_outline", WEIGHT, 0, true);

    private record Outline(AABB box, float r, float g, float b, float a) {}

    static void render(RenderLevelStageEvent e) {
        if (e.getStage() != RenderLevelStageEvent.Stage.AFTER_PARTICLES || !ClientState.buildMode()) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null) return;

        List<Outline> out = new ArrayList<>();
        if (mc.screen == null) {
            // The block you'd pick as the corner: white, a little see-through so it reads apart from the selection.
            BlockHitResult hit = BuildInput.crosshairHit(mc);
            if (hit != null) out.add(new Outline(new AABB(hit.getBlockPos()).inflate(0.002), 1f, 1f, 1f, 0.8f));
        }
        Box sel = ClientBuild.selection;
        if (sel != null) {
            out.add(new Outline(sel.aabb().inflate(0.01), 1f, 1f, 1f, 1f));
            // The clicked corner (lower front right), which stays put while resizing.
            out.add(new Outline(new AABB(ClientBuild.anchorOf(sel, ClientBuild.facing)).deflate(0.15), 1f, 0.85f, 0.2f, 1f));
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
        if (out.isEmpty()) return;

        Vec3 cam = e.getCamera().getPosition();
        PoseStack ps = e.getPoseStack();
        ps.pushPose();
        ps.translate(-cam.x, -cam.y, -cam.z);
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        VertexConsumer edge = buffers.getBuffer(EDGE);
        for (Outline o : out) LevelRenderer.renderLineBox(ps, edge, o.box(), 0.05f, 0.05f, 0.05f, 0.45f * o.a());
        buffers.endBatch(EDGE);
        VertexConsumer line = buffers.getBuffer(LINE);
        for (Outline o : out) LevelRenderer.renderLineBox(ps, line, o.box(), o.r(), o.g(), o.b(), o.a());
        buffers.endBatch(LINE);
        ps.popPose();
    }

    private SelectionRenderer() {}
}
