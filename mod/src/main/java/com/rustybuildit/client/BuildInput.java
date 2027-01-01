package com.rustybuildit.client;

import com.rustybuildit.ClientState;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.Camera;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.world.level.ClipContext;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import org.joml.Vector3f;

/**
 * Build mode input. With the panel closed you fly as in Spectator. Right-click puts the
 * selection's corner on the block under the crosshair, Alt+right-click puts it in the air in
 * front of you, and the sizing keys (numpad by default) change its width, height and depth. The
 * left button never selects, so it can be held to look around. With the panel open, PanelInput
 * keeps the movement keys working, and the same clicks work beside the panel, under the mouse.
 */
public final class BuildInput {
    public static final double REACH = 256;

    /** Before vanilla handles the keys: take over left/right/middle click in Build mode. */
    static void preTick(Minecraft mc) {
        if (!ClientState.buildMode() || mc.player == null || mc.screen != null) return;
        Options o = mc.options;
        while (o.keyAttack.consumeClick()) { }
        while (o.keyUse.consumeClick()) {
            Vector3f look = mc.gameRenderer.getMainCamera().getLookVector();
            placeCorner(mc, new Vec3(look.x(), look.y(), look.z()));
        }
        while (o.keyPickItem.consumeClick()) { }
    }

    /** A right-click along a direction: the corner on the first block that way or, with Alt, in the air. */
    static void placeCorner(Minecraft mc, Vec3 dir) {
        Vec3 from = mc.gameRenderer.getMainCamera().getPosition();
        if (Screen.hasAltDown()) {
            ClientBuild.placeCornerAt(airPoint(mc, from, dir), mc.player.getDirection());
            return;
        }
        BlockHitResult hit = ray(mc, from, dir);
        if (hit != null) ClientBuild.placeAt(hit, mc.player.getDirection());
    }

    public static BlockHitResult crosshairHit(Minecraft mc) {
        Camera cam = mc.gameRenderer.getMainCamera();
        Vector3f look = cam.getLookVector();
        return ray(mc, cam.getPosition(), new Vec3(look.x(), look.y(), look.z()));
    }

    /** The block under a point of the screen (GUI coordinates). */
    public static BlockHitResult mouseHit(Minecraft mc, double mx, double my) {
        return ray(mc, mc.gameRenderer.getMainCamera().getPosition(), mouseDir(mc, mx, my));
    }

    /** How far in front of you Alt+right-click puts the corner. */
    public static final double AIR_REACH = 4;

    /** tan(half the vertical field of view) last drawn: flying fast or being underwater changes it. 0 until then. */
    static double drawnTan;

    /** The mouse's direction from the camera (GUI coordinates). */
    public static Vec3 mouseDir(Minecraft mc, double mx, double my) {
        Camera cam = mc.gameRenderer.getMainCamera();
        int w = mc.getWindow().getGuiScaledWidth(), h = mc.getWindow().getGuiScaledHeight();
        double nx = mx / w * 2 - 1, ny = 1 - my / h * 2;
        double tanV = drawnTan > 0 ? drawnTan : Math.tan(Math.toRadians(mc.options.fov().get() / 2.0));
        double aspect = (double) mc.getWindow().getWidth() / mc.getWindow().getHeight();
        Vector3f look = cam.getLookVector(), up = cam.getUpVector(), left = cam.getLeftVector();
        return new Vec3(look.x(), look.y(), look.z())
                .add(up.x() * ny * tanV, up.y() * ny * tanV, up.z() * ny * tanV)
                .add(-left.x() * nx * tanV * aspect, -left.y() * nx * tanV * aspect, -left.z() * nx * tanV * aspect)
                .normalize();
    }

    /**
     * A block in the air along a direction: AIR_REACH blocks out, or just in front of the first
     * block in the way. Inside rock (flying underground) blocks are ignored.
     */
    public static net.minecraft.core.BlockPos airPoint(Minecraft mc, Vec3 from, Vec3 dir) {
        net.minecraft.core.BlockPos far = net.minecraft.core.BlockPos.containing(from.add(dir.scale(AIR_REACH)));
        if (mc.level == null || !mc.level.getBlockState(net.minecraft.core.BlockPos.containing(from)).isAir()) return far;
        BlockHitResult r = mc.level.clip(new ClipContext(from, from.add(dir.scale(AIR_REACH)),
                ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, mc.player));
        return r.getType() == HitResult.Type.BLOCK ? r.getBlockPos().relative(r.getDirection()) : far;
    }

    static BlockHitResult ray(Minecraft mc, Vec3 from, Vec3 dir) {
        if (mc.level == null || mc.player == null) return null;
        BlockHitResult r = mc.level.clip(new ClipContext(from, from.add(dir.scale(REACH)),
                ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, mc.player));
        return r.getType() == HitResult.Type.BLOCK ? r : null;
    }

    public static boolean down(Minecraft mc, KeyMapping k) {
        InputConstants.Key key = k.getKey();
        return key.getType() == InputConstants.Type.KEYSYM && key.getValue() != InputConstants.UNKNOWN.getValue()
                && InputConstants.isKeyDown(mc.getWindow().getWindow(), key.getValue());
    }

    private BuildInput() {}
}
