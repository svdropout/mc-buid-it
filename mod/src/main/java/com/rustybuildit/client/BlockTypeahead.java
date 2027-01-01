package com.rustybuildit.client;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.function.ToLongFunction;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Block;
import org.lwjgl.glfw.GLFW;

/**
 * Block-name type-ahead under a text box: the best matches from every block in the game (other
 * mods' too) while you type. Up / Down move, Enter or Tab or a click picks, Esc closes. Used by the
 * Blocks tab search and by Build → Fill → Block.
 *
 * <p>The owner calls {@link #update()} from the box's responder (it ignores the change it makes
 * itself when picking), and the screen routes keys, clicks and drawing to it.
 */
final class BlockTypeahead {
    private static final int MAX = 6, ROW_H = 18;
    private static List<Block> allBlocks;

    private final EditBox box;
    private final Font font;
    private final int width;
    private final Supplier<Set<Block>> near;
    private final ToLongFunction<Block> count;
    private final Consumer<Block> onPick;
    private List<Block> suggestions = List.of();
    private int index;
    private boolean closed, picking;

    /**
     * @param near   blocks around you (ranked first); may be empty
     * @param count  the count shown on the right (0 shows nothing)
     * @param onPick what picking does; it usually sets the box's text with {@link #setQuietly}
     */
    BlockTypeahead(EditBox box, Font font, int width, Supplier<Set<Block>> near, ToLongFunction<Block> count, Consumer<Block> onPick) {
        this.box = box;
        this.font = font;
        this.width = width;
        this.near = near;
        this.count = count;
        this.onPick = onPick;
    }

    /** Call from the box's responder: recomputes the matches for its text. */
    void update() {
        if (picking) return;
        closed = false;
        String text = box.getValue().trim();
        // Block states ("oak_stairs[facing=east]") are typed by hand: no suggestions then.
        List<Block> r = text.contains("[") ? List.of() : rank(text, near.get(), allBlocks(), MAX);
        // Nothing to suggest once the box holds exactly the one match (by name or id).
        if (r.size() == 1 && (r.get(0).getName().getString().equalsIgnoreCase(text) || shortId(r.get(0)).equalsIgnoreCase(text))) {
            r = List.of();
        }
        suggestions = r;
        index = 0;
    }

    /** Sets the box's text without reopening the suggestions. */
    void setQuietly(String text) {
        picking = true;
        box.setValue(text);
        picking = false;
    }

    boolean showing() {
        return box.isVisible() && box.isFocused() && !closed && !suggestions.isEmpty();
    }

    List<Block> suggestions() {
        return showing() ? suggestions : List.of();
    }

    void pick(Block b) {
        closed = true;
        suggestions = List.of();
        onPick.accept(b);
    }

    /** Picks the highlighted suggestion (for tests). */
    void pickHighlighted() {
        if (showing()) pick(suggestions.get(index));
    }

    /** Up / Down move through the suggestions; Enter or Tab picks; Esc closes them. */
    boolean key(int key) {
        if (!showing()) return false;
        switch (key) {
            case GLFW.GLFW_KEY_DOWN -> index = (index + 1) % suggestions.size();
            case GLFW.GLFW_KEY_UP -> index = Math.floorMod(index - 1, suggestions.size());
            case GLFW.GLFW_KEY_ENTER, GLFW.GLFW_KEY_KP_ENTER, GLFW.GLFW_KEY_TAB -> pick(suggestions.get(index));
            case GLFW.GLFW_KEY_ESCAPE -> closed = true;
            default -> { return false; }
        }
        return true;
    }

    boolean click(double mx, double my) {
        if (!showing()) return false;
        int x = box.getX(), y = box.getY() + box.getHeight();
        if (mx < x || mx >= x + width || my < y || my >= y + suggestions.size() * ROW_H) return false;
        pick(suggestions.get((int) (my - y) / ROW_H));
        return true;
    }

    /** Drawn by the screen after everything else, so it sits over what's below the box. */
    void render(GuiGraphics g, int mx, int my) {
        if (!showing()) return;
        int x = box.getX(), y = box.getY() + box.getHeight(), w = width, h = suggestions.size() * ROW_H;
        g.pose().pushPose();
        g.pose().translate(0, 0, 400);
        g.fill(x, y, x + w, y + h + 2, 0xFFA0A0A0);
        g.fill(x + 1, y, x + w - 1, y + h + 1, 0xFF101010);
        for (int i = 0; i < suggestions.size(); i++) {
            Block b = suggestions.get(i);
            int ry = y + i * ROW_H;
            boolean hover = mx >= x && mx < x + w && my >= ry && my < ry + ROW_H;
            if (i == index || hover) g.fill(x + 1, ry, x + w - 1, ry + ROW_H, i == index ? 0xFF3A3A5A : 0xFF2A2A2A);
            ItemStack icon = new ItemStack(b.asItem());
            if (!icon.is(Items.AIR)) g.renderItem(icon, x + 2, ry + 1);
            else {
                g.fill(x + 4, ry + 3, x + 16, ry + 15, 0xFF000000);
                g.fill(x + 5, ry + 4, x + 15, ry + 14, BlockOutlines.swatch(b));
            }
            long n = count.applyAsLong(b);
            String right = n > 0 ? String.format("%,d", n) : "";
            int rw = font.width(right);
            if (n > 0) g.drawString(font, right, x + w - rw - 4, ry + 5, 0xFF909090);
            String mod = modName(b);
            String name = b.getName().getString();
            int tx = x + 22, room = x + w - rw - 8 - tx;
            String shownName = font.plainSubstrByWidth(name, room);
            g.drawString(font, shownName, tx, ry + 5, 0xFFFFFFFF);
            if (mod != null && shownName.length() == name.length()) {
                String m = font.plainSubstrByWidth(" · " + mod, room - font.width(name));
                g.drawString(font, m, tx + font.width(name), ry + 5, 0xFF808080);
            }
        }
        g.pose().popPose();
    }

    // ---- matching ----

    /** A block's id without "minecraft:" (other mods keep their prefix), as Fill takes it. */
    static String shortId(Block b) {
        String id = BuiltInRegistries.BLOCK.getKey(b).toString();
        return id.startsWith("minecraft:") ? id.substring(10) : id;
    }

    /** Every block in the game, including other mods' (built once). */
    static List<Block> allBlocks() {
        if (allBlocks == null) {
            List<Block> all = new ArrayList<>();
            for (Block b : BuiltInRegistries.BLOCK) if (!b.defaultBlockState().isAir()) all.add(b);
            allBlocks = all;
        }
        return allBlocks;
    }

    /** The mod a block comes from, for blocks that aren't vanilla; null for Minecraft's own. */
    static String modName(Block b) {
        String ns = BuiltInRegistries.BLOCK.getKey(b).getNamespace();
        if (ns.equals("minecraft")) return null;
        return net.neoforged.fml.ModList.get().getModContainerById(ns).map(c -> c.getModInfo().getDisplayName()).orElse(ns);
    }

    /**
     * Ranks matches for the text: blocks near you first, then names that start with it, then
     * names (or ids) with a word that starts with it, then any that contain it; shorter names first.
     */
    static List<Block> rank(String query, Set<Block> near, List<Block> pool, int max) {
        String q = query.trim().toLowerCase(Locale.ROOT);
        if (q.startsWith("minecraft:")) q = q.substring(10);
        if (q.isEmpty()) return List.of();
        String qid = q.replace(' ', '_');
        record Hit(Block b, int score, String name) {}
        List<Hit> hits = new ArrayList<>();
        for (Block b : pool) {
            String name = b.getName().getString(), lower = name.toLowerCase(Locale.ROOT);
            var key = BuiltInRegistries.BLOCK.getKey(b);
            String path = key.getPath(), full = key.toString();
            int score;
            if (lower.startsWith(q) || path.startsWith(qid) || full.startsWith(qid)) score = 1;
            else if (lower.contains(" " + q) || path.contains("_" + qid)) score = 2;
            else if (lower.contains(q) || full.contains(qid)) score = 3;
            else continue;
            if (near.contains(b)) score -= 10;
            hits.add(new Hit(b, score, name));
        }
        hits.sort(Comparator.<Hit>comparingInt(Hit::score).thenComparingInt(h -> h.name().length()).thenComparing(Hit::name));
        List<Block> out = new ArrayList<>();
        for (int i = 0; i < Math.min(max, hits.size()); i++) out.add(hits.get(i).b());
        return out;
    }
}
