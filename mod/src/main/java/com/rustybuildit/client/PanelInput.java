package com.rustybuildit.client;

import java.util.function.Predicate;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Options;
import net.minecraft.client.player.Input;

/**
 * Movement while the Build panel is open. NeoForge switches movement key bindings off whenever
 * a screen is open, so while the panel is up the player's input is replaced with this one, which
 * reads the keys directly. The vanilla input goes back when the panel closes.
 */
public final class PanelInput extends Input {
    /** How a key's state is read (the dev self-test swaps this to simulate key presses). */
    public static Predicate<KeyMapping> keyDown = k -> BuildInput.down(Minecraft.getInstance(), k) && !Shortcuts.holds(k);

    @Override
    public void tick(boolean slow, float sneakSpeed) {
        Minecraft mc = Minecraft.getInstance();
        // Never outlive the panel: if it closed without handing movement back, do it now.
        if (!(mc.screen instanceof BuildScreen) && mc.player != null && mc.player.input == this) {
            Input normal = new net.minecraft.client.player.KeyboardInput(mc.options);
            mc.player.input = normal;
            normal.tick(slow, sneakSpeed);
            return;
        }
        boolean active = mc.screen instanceof BuildScreen s && !s.typing();
        Options o = mc.options;
        up = active && keyDown.test(o.keyUp);
        down = active && keyDown.test(o.keyDown);
        left = active && keyDown.test(o.keyLeft);
        right = active && keyDown.test(o.keyRight);
        jumping = active && keyDown.test(o.keyJump);
        shiftKeyDown = active && keyDown.test(o.keyShift);
        forwardImpulse = up == down ? 0 : up ? 1 : -1;
        leftImpulse = left == right ? 0 : left ? 1 : -1;
        if (slow) {
            forwardImpulse *= sneakSpeed;
            leftImpulse *= sneakSpeed;
        }
        if (mc.player != null && active) mc.player.setSprinting(up && keyDown.test(o.keySprint));
    }
}
