package com.mcbuildit.client;

import net.minecraft.ChatFormatting;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.FittingMultiLineTextWidget;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;

/** The Build panel's Help: every control in one scrollable page. Key names follow your bindings. */
public final class HelpScreen extends Screen {
    private static final int W = 320;
    private final Screen parent;

    public HelpScreen(Screen parent) {
        super(Component.literal("MC Build It: Help"));
        this.parent = parent;
    }

    private static String key(KeyMapping k) {
        return McBuildItClient.keyName(k);
    }

    static Component text() {
        var o = net.minecraft.client.Minecraft.getInstance().options;
        KeyMapping[] r = McBuildItClient.RESIZE;
        MutableComponent t = Component.empty();
        section(t, "Flying", true);
        line(t, key(o.keyUp) + key(o.keyLeft) + key(o.keyDown) + key(o.keyRight) + " fly, " + key(o.keyJump) + " / "
                + key(o.keyShift) + " up and down, " + key(o.keySprint) + " faster. Scroll the mouse wheel over the world to change your speed.");
        section(t, "Selecting", false);
        line(t, "Left-click a block: the block in front of the face you clicked becomes the selection's lower front right "
                + "corner, and the box grows to your left, up and away from you.");
        line(t, "Right-click: puts the corner in the air " + (int) BuildInput.AIR_REACH + " blocks in front of you (or just "
                + "before a wall). Underground inside rock it goes straight " + (int) BuildInput.AIR_REACH + " blocks out.");
        line(t, key(r[0]) + "/" + key(r[1]) + ", " + key(r[2]) + "/" + key(r[3]) + ", " + key(r[4]) + "/" + key(r[5])
                + ": width, height and depth + and −, keeping the corner where it is. Hold Shift for 5 at a time.");
        line(t, key(McBuildItClient.NUMPAD_MODE) + ": switch those keys to moving the corner instead (left/right, up/down, "
                + "away/back) and back again.");
        section(t, "With the panel open", false);
        line(t, key(McBuildItClient.OPEN) + " opens and closes the panel. You can still fly. Click the world beside the panel "
                + "to put the corner on a block, Alt+click to put it in the air there, and drag with the right mouse button to look around.");
        line(t, "The ▲ ▼ buttons next to Corner and Size change them by 1 (Shift: 5). Enter leaves a text field.");
        line(t, "Ctrl+Z undoes, Ctrl+Shift+Z redoes.");
        section(t, "Places", false);
        line(t, "The world spawn, players, your bed, where you last died, and the structures and dungeons found so far "
                + "(they're added as you fly near them), nearest first. The arrow points the way from where you're facing. "
                + "Fly there teleports you, even to another dimension. Save spot remembers where you are, for this world.");
        section(t, "Blocks", false);
        line(t, "Every block type in the chunks around you, most common first. Tick one (or press Ores or Chests) to "
                + "outline it through walls, nearest " + BlockOutlines.MAX_BOXES + " at most; the outlines stay while the panel is "
                + "closed. Use for Fill makes it the block for Fill → Block.");
        section(t, "Fill", false);
        line(t, "Block fills with one block. Land makes natural ground: Hills generates rolling terrain that joins the "
                + "ground around it; Flat fills the whole selection. Clipboard places what you copied at the corner (gold box). "
                + "AI designs something from your description; drop up to 3 images on the window to show it what you mean.");
        section(t, "Library", false);
        line(t, "Save the selection, then place it again anywhere. Export all writes a .zip the website can import; drop a "
                + "library .zip on the game window to import it.");
        return t;
    }

    private static void section(MutableComponent t, String title, boolean first) {
        if (!first) t.append("\n");
        t.append(Component.literal(title).withStyle(ChatFormatting.YELLOW)).append("\n");
    }

    private static void line(MutableComponent t, String s) {
        t.append(Component.literal("• " + s + "\n"));
    }

    @Override
    protected void init() {
        int w = Math.min(W, width - 20);
        addRenderableWidget(new FittingMultiLineTextWidget((width - w) / 2, 32, w, height - 32 - 40, text(), font));
        addRenderableWidget(Button.builder(Component.translatable("gui.done"), b -> onClose())
                .bounds((width - 200) / 2, height - 30, 200, 20).build());
    }

    @Override
    public void render(GuiGraphics g, int mx, int my, float pt) {
        super.render(g, mx, my, pt);
        g.drawCenteredString(font, title, width / 2, 14, 0xFFFFFF);
    }

    @Override
    public void onClose() {
        minecraft.setScreen(parent);
    }
}
