package com.rustybuildit.client;

import com.rustybuildit.ClientState;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.Camera;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;
import net.minecraft.world.level.ClipContext;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import org.joml.Vector3f;

/**
 * Build mode input. With the panel closed you fly as in Spectator and left-click puts the
 * selection's corner on the block under the crosshair, right-click puts it in the air in front
 * of you, and the sizing keys (numpad by default)
 * change its width, height and depth. With the panel open, PanelInput keeps the movement keys
 * working and clicking the world beside the panel places the corner under the mouse.
 */
public final class BuildInput {
    public static final double REACH = 256;

    /** Before vanilla handles the keys: take over left/right/middle click in Build mode. */
    static void preTick(Minecraft mc) {
        if (!ClientState.buildMode() || mc.player == null || mc.screen != null) return;
        Options o = mc.options;
        while (o.keyAttack.consumeClick()) {
            BlockHitResult hit = crosshairHit(mc);
            if (hit != null) ClientBuild.placeAt(hit, mc.player.getDirection());
        }
        // Right-click: the corner in the air in front of you.
        while (o.keyUse.consumeClick()) {
            Camera cam = mc.gameRenderer.getMainCamera();
            Vector3f look = cam.getLookVector();
            ClientBuild.placeCornerAt(airPoint(mc, cam.getPosition(), new Vec3(look.x(), look.y(), look.z())), mc.player.getDirection());
        }
        while (o.keyPickItem.consumeClick()) { }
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

    /** How far in front of you a right-click (or Alt+click) puts the corner. */
    public static final double AIR_REACH = 4;

    /** The mouse's direction from the camera (GUI coordinates). */
    public static Vec3 mouseDir(Minecraft mc, double mx, double my) {
        Camera cam = mc.gameRenderer.getMainCamera();
        int w = mc.getWindow().getGuiScaledWidth(), h = mc.getWindow().getGuiScaledHeight();
        double nx = mx / w * 2 - 1, ny = 1 - my / h * 2;
        double tanV = Math.tan(Math.toRadians(mc.options.fov().get() / 2.0));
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
