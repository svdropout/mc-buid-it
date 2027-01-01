package com.rustybuildit.client;

import com.rustybuildit.ClientState;
import com.mojang.blaze3d.platform.InputConstants;
import java.util.List;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import net.neoforged.neoforge.client.settings.IKeyConflictContext;
import net.neoforged.neoforge.client.settings.KeyConflictContext;
import net.neoforged.neoforge.client.settings.KeyModifier;
import org.lwjgl.glfw.GLFW;

/**
 * Build mode's editing keys, with the panel open or closed: Ctrl (Cmd on a Mac) + X / C / V / Z / Y,
 * Cmd+D (Ctrl+Shift+D off the Mac), and Delete. They only exist while building, so the same keys keep their
 * usual meaning, for the game and other mods, everywhere else.
 */
public final class Shortcuts {
    /** Whether Shift has to be up or down, for the default keys (a key binding has room for one modifier only). */
    private enum Shift { ANY, UP, DOWN }

    /** One shortcut. Bound to another key, it's an ordinary binding and Shift no longer matters. */
    public static final class Shortcut extends KeyMapping {
        private final Shift shift;
        private final Runnable action;
        /** Done for this press; waits for the key to come up, so holding it doesn't repeat the edit. */
        private boolean held;

        private Shortcut(String name, KeyModifier modifier, int key, Shift shift, Runnable action) {
            super("key.rustybuildit." + name, KeyConflictContext.UNIVERSAL, modifier, InputConstants.Type.KEYSYM, key, "key.categories.rustybuildit");
            this.shift = shift;
            this.action = action;
            setKeyConflictContext(new IKeyConflictContext() {
                @Override
                public boolean isActive() {
                    return ClientState.buildMode() && (shift == Shift.ANY || !isDefault() || Screen.hasShiftDown() == (shift == Shift.DOWN));
                }

                @Override
                public boolean conflicts(IKeyConflictContext other) {
                    return other != KeyConflictContext.IN_GAME;
                }
            });
        }

        @Override
        public Component getTranslatedKeyMessage() {
            Component key = super.getTranslatedKeyMessage();
            return shift == Shift.DOWN && isDefault() ? Component.translatable("neoforge.controlsgui.shift", key) : key;
        }

        private void press() {
            if (held) return;
            held = true;
            action.run();
        }
    }

    public static final Shortcut CUT = ctrl("cut", GLFW.GLFW_KEY_X, Shift.ANY, () -> edit("cut"));
    public static final Shortcut COPY = ctrl("copy", GLFW.GLFW_KEY_C, Shift.ANY, () -> edit("copy"));
    public static final Shortcut PASTE = ctrl("paste", GLFW.GLFW_KEY_V, Shift.ANY, Shortcuts::paste);
    public static final Shortcut UNDO = ctrl("undo", GLFW.GLFW_KEY_Z, Shift.UP, () -> send("undo"));
    public static final Shortcut REDO = ctrl("redo", GLFW.GLFW_KEY_Y, Shift.ANY, () -> send("redo"));
    /** Off the Mac, Ctrl is also Sprint and D flies right, so it needs Shift too. */
    public static final Shortcut DESELECT = ctrl("deselect", GLFW.GLFW_KEY_D, Minecraft.ON_OSX ? Shift.ANY : Shift.DOWN, Shortcuts::deselect);
    public static final Shortcut CLEAR = new Shortcut("clear", KeyModifier.NONE, GLFW.GLFW_KEY_DELETE, Shift.ANY, () -> edit("clear"));
    /** The key marked "delete" on Mac laptops. */
    public static final Shortcut CLEAR_2 = new Shortcut("clear_2", KeyModifier.NONE, GLFW.GLFW_KEY_BACKSPACE, Shift.ANY, () -> edit("clear"));

    static final List<Shortcut> ALL = List.of(CUT, COPY, PASTE, CLEAR, CLEAR_2, DESELECT, UNDO, REDO);

    private static Shortcut ctrl(String name, int key, Shift shift, Runnable action) {
        return new Shortcut(name, KeyModifier.CONTROL, key, shift, action);
    }

    /** Every tick: runs what was pressed with the panel closed. */
    static void tick(Minecraft mc) {
        for (Shortcut s : ALL) {
            while (s.consumeClick()) {
                if (ClientState.buildMode() && mc.screen == null) s.press();
            }
            if (s.held && !BuildInput.down(mc, s)) s.held = false;
        }
    }

    /** For the open panel (not while typing in a field): true if the key press was a shortcut. */
    static boolean panelKey(int key, int scan) {
        InputConstants.Key k = InputConstants.getKey(key, scan);
        for (Shortcut s : ALL) {
            if (s.isActiveAndMatches(k)) {
                s.press();
                return true;
            }
        }
        return false;
    }

    /** True while this key is down for a shortcut, so D in Cmd+D doesn't also fly you right. */
    static boolean holds(KeyMapping k) {
        for (Shortcut s : ALL) if (s.held && s.getKey().equals(k.getKey())) return true;
        return false;
    }

    private static void edit(String op) {
        if (ClientBuild.selection == null) say("Nothing selected.", false);
        else send(op);
    }

    private static void paste() {
        if (ClientBuild.selection == null) say("Select where to paste first.", false);
        else if (ClientBuild.clipSize == null) say("The clipboard is empty: Copy or Cut first.", false);
        else if (!busy()) ClientBuild.paste();
    }

    private static void deselect() {
        if (ClientBuild.selection == null) return;
        ClientBuild.setSelection(null);
        say("Deselected.", true);
    }

    private static void send(String op) {
        if (!busy()) ClientBuild.send(op);
    }

    private static boolean busy() {
        if (ClientBuild.busy) say("Still working on the last edit.", false);
        return ClientBuild.busy;
    }

    /** Shows a message in the panel, or above the hotbar when it's closed (as edit results do). */
    private static void say(String text, boolean ok) {
        ClientBuild.status = text;
        ClientBuild.statusOk = ok;
        ClientBuild.onChange.run();
        Minecraft mc = Minecraft.getInstance();
        if (!(mc.screen instanceof BuildScreen) && mc.player != null) mc.player.displayClientMessage(Component.literal(text), true);
    }

    private Shortcuts() {}
}
