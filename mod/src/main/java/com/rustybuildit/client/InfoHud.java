package com.rustybuildit.client;

import com.rustybuildit.ClientConfig;
import com.rustybuildit.ClientState;
import java.util.List;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceKey;
import net.minecraft.util.Mth;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

/** The Info panel: dimension, position, facing, chunk and speed, top-left while in Build mode. */
public final class InfoHud {
    private static final String[] FACING = {
        "south", "south-west", "west", "north-west", "north", "north-east", "east", "south-east"
    };
    private static Vec3 lastPos;
    private static double speed; // blocks per second, smoothed

    /** Called every client tick to measure speed. */
    public static void tick(Minecraft mc) {
        if (mc.player == null) { lastPos = null; return; }
        Vec3 p = mc.player.position();
        if (lastPos != null) speed = speed * 0.8 + p.distanceTo(lastPos) * 20 * 0.2;
        lastPos = p;
    }

    public static void render(GuiGraphics g, DeltaTracker dt) {
        Minecraft mc = Minecraft.getInstance();
        if (!ClientState.buildMode() || !ClientConfig.SHOW_INFO.get() || mc.player == null
                || mc.options.hideGui || mc.getDebugOverlay().showDebugScreen()) return;

        var p = mc.player;
        int bx = Mth.floor(p.getX()), by = Mth.floor(p.getY()), bz = Mth.floor(p.getZ());
        int dir = Math.floorMod(Math.round(Mth.wrapDegrees(p.getYRot()) / 45f), 8);
        List<Component> lines = List.of(
                Component.translatable("rustybuildit.info.title"),
                Component.literal(dimensionName(p.level().dimension())),
                Component.literal("X " + bx + "  Y " + by + "  Z " + bz),
                Component.translatable("rustybuildit.info.facing", FACING[dir], bx >> 4, bz >> 4),
                Component.translatable("rustybuildit.info.speed", String.format("%.0f", speed)));

        Font font = mc.font;
        int w = 0;
        for (Component c : lines) w = Math.max(w, font.width(c));
        // Beside the Build panel while it's open, top-left otherwise.
        int x = mc.screen instanceof BuildScreen b ? b.panelWidth() + 6 : 4, y = 4, lh = font.lineHeight + 2;
        g.fill(x - 2, y - 2, x + w + 4, y + lines.size() * lh + 1, 0x90000000);
        for (int i = 0; i < lines.size(); i++) {
            g.drawString(font, lines.get(i), x + 1, y + 1 + i * lh, i == 0 ? 0xFFFFFF55 : i == 2 ? 0xFFFFFFFF : 0xFFE0E0E0);
        }
    }

    static String dimensionName(ResourceKey<Level> dim) {
        if (dim == Level.OVERWORLD) return "Overworld";
        if (dim == Level.NETHER) return "Nether";
        if (dim == Level.END) return "The End";
        return dim.location().toString();
    }

    private InfoHud() {}
}
