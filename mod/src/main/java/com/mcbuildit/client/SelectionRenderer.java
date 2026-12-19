package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mcbuildit.edit.Box;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;

/**
 * Draws Build mode outlines in the world: the selection (white), the block you'd click (grey),
 * and where Transform or Fill → Clipboard would put blocks (blue / gold).
 */
public final class SelectionRenderer {
    static void render(RenderLevelStageEvent e) {
        if (e.getStage() != RenderLevelStageEvent.Stage.AFTER_PARTICLES || !ClientState.buildMode()) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null) return;

        Vec3 cam = e.getCamera().getPosition();
        PoseStack ps = e.getPoseStack();
        ps.pushPose();
        ps.translate(-cam.x, -cam.y, -cam.z);
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        VertexConsumer lines = buffers.getBuffer(RenderType.lines());

        if (mc.screen == null) {
            BlockHitResult hit = BuildInput.crosshairHit(mc);
            if (hit != null) LevelRenderer.renderLineBox(ps, lines, new AABB(hit.getBlockPos()).inflate(0.002), 0f, 0f, 0f, 0.5f);
        }
        Box sel = ClientBuild.selection;
        if (sel != null) {
            LevelRenderer.renderLineBox(ps, lines, sel.aabb().inflate(0.01), 1f, 1f, 1f, 1f);
            // The clicked corner (lower front right), which stays put while resizing.
            LevelRenderer.renderLineBox(ps, lines, new AABB(ClientBuild.anchorOf(sel, ClientBuild.facing)).deflate(0.15), 1f, 0.85f, 0.2f, 1f);
        }

        Box preview = null;
        float r = 0, g = 0, b = 0;
        boolean panel = mc.screen instanceof BuildScreen;
        if (panel && ClientBuild.libraryOpen) {
            preview = ClientBuild.libraryPreview();
            r = 1f; g = 0.8f; b = 0.2f;
        } else if (ClientBuild.section == ClientBuild.Section.TRANSFORM && panel) {
            Box t = ClientBuild.transformPreview();
            if (t != null && !t.equals(sel)) { preview = t; r = 0.35f; g = 0.65f; b = 1f; }
        } else if (ClientBuild.section == ClientBuild.Section.FILL && ClientBuild.fillKind == ClientBuild.FillKind.CLIPBOARD) {
            preview = ClientBuild.pastePreview();
            r = 1f; g = 0.8f; b = 0.2f;
        }
        if (preview != null) LevelRenderer.renderLineBox(ps, lines, preview.aabb().inflate(0.03), r, g, b, 1f);

        ps.popPose();
        buffers.endBatch(RenderType.lines());
    }

    private SelectionRenderer() {}
}
