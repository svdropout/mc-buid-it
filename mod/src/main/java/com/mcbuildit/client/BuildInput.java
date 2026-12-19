package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.Camera;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;
import net.minecraft.client.player.Input;
import net.minecraft.world.level.ClipContext;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.MovementInputUpdateEvent;
import org.joml.Vector3f;

/**
 * Build mode input. With the panel closed you fly as in Spectator and left-click puts the
 * selection on the block under the crosshair. With the panel open the movement keys still fly
 * you around (NeoForge switches them off while a screen is open, so we read the keys directly),
 * and clicking the world beside the panel picks the block under the mouse.
 */
public final class BuildInput {
    public static final double REACH = 256;

    /** Before vanilla handles the keys: take over left/right/middle click in Build mode. */
    static void preTick(Minecraft mc) {
        if (!ClientState.buildMode() || mc.player == null || mc.screen != null) return;
        Options o = mc.options;
        while (o.keyAttack.consumeClick()) {
            BlockHitResult hit = crosshairHit(mc);
            if (hit != null) ClientBuild.placeOn(hit.getBlockPos());
        }
        while (o.keyUse.consumeClick()) { /* nothing yet: keep Spectator's menus out of the way */ }
        while (o.keyPickItem.consumeClick()) { }
    }

    public static BlockHitResult crosshairHit(Minecraft mc) {
        Camera cam = mc.gameRenderer.getMainCamera();
        Vector3f look = cam.getLookVector();
        return ray(mc, cam.getPosition(), new Vec3(look.x(), look.y(), look.z()));
    }

    /** The block under a point of the screen (GUI coordinates). */
    public static BlockHitResult mouseHit(Minecraft mc, double mx, double my) {
        Camera cam = mc.gameRenderer.getMainCamera();
        int w = mc.getWindow().getGuiScaledWidth(), h = mc.getWindow().getGuiScaledHeight();
        double nx = mx / w * 2 - 1, ny = 1 - my / h * 2;
        double tanV = Math.tan(Math.toRadians(mc.options.fov().get() / 2.0));
        double aspect = (double) mc.getWindow().getWidth() / mc.getWindow().getHeight();
        Vector3f look = cam.getLookVector(), up = cam.getUpVector(), left = cam.getLeftVector();
        Vec3 dir = new Vec3(look.x(), look.y(), look.z())
                .add(up.x() * ny * tanV, up.y() * ny * tanV, up.z() * ny * tanV)
                .add(-left.x() * nx * tanV * aspect, -left.y() * nx * tanV * aspect, -left.z() * nx * tanV * aspect)
                .normalize();
        return ray(mc, cam.getPosition(), dir);
    }

    static BlockHitResult ray(Minecraft mc, Vec3 from, Vec3 dir) {
        if (mc.level == null || mc.player == null) return null;
        BlockHitResult r = mc.level.clip(new ClipContext(from, from.add(dir.scale(REACH)),
                ClipContext.Block.OUTLINE, ClipContext.Fluid.NONE, mc.player));
        return r.getType() == HitResult.Type.BLOCK ? r : null;
    }

    /** Flying with the panel open: drive the movement input from the raw key state. */
    static void onMovementInput(MovementInputUpdateEvent e) {
        Minecraft mc = Minecraft.getInstance();
        if (!(mc.screen instanceof BuildScreen screen) || screen.typing()) return;
        Options o = mc.options;
        Input in = e.getInput();
        in.up = down(mc, o.keyUp);
        in.down = down(mc, o.keyDown);
        in.left = down(mc, o.keyLeft);
        in.right = down(mc, o.keyRight);
        in.jumping = down(mc, o.keyJump);
        in.shiftKeyDown = down(mc, o.keyShift);
        in.forwardImpulse = in.up == in.down ? 0 : in.up ? 1 : -1;
        in.leftImpulse = in.left == in.right ? 0 : in.left ? 1 : -1;
        if (mc.player != null) mc.player.setSprinting(in.up && down(mc, o.keySprint));
    }

    static boolean down(Minecraft mc, KeyMapping k) {
        InputConstants.Key key = k.getKey();
        return key.getType() == InputConstants.Type.KEYSYM && key.getValue() != InputConstants.UNKNOWN.getValue()
                && InputConstants.isKeyDown(mc.getWindow().getWindow(), key.getValue());
    }

    private BuildInput() {}
}
