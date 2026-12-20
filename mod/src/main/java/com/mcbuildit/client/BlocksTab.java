package com.mcbuildit.client;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import net.minecraft.ChatFormatting;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.components.MultiLineTextWidget;
import net.minecraft.client.gui.components.ObjectSelectionList;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.components.tabs.Tab;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Block;

/**
 * The Blocks tab: the block types in the chunks around you with counts. Tick one to outline it
 * through walls (Ores / Chests presets), or send it to Fill → Block. Typing in the search box
 * suggests any block in the game, so you can also pick one that isn't near you.
 */
final class BlocksTab implements Tab {
    private static final int GAP = 4, ROW = 20, ITEM_H = 20, CHECK_W = 14;

    static String search = "";
    static Block selectedBlock;
    /** Blocks picked from the type-ahead that aren't near you: listed with a count of 0. */
    static final java.util.Set<Block> picked = new java.util.LinkedHashSet<>();

    /** Type-ahead: the best matches for the search, shown under the box while you type. */
    private static final int SUGGEST_MAX = 6, SUGGEST_H = 18;
    private List<Block> suggestions = List.of();
    private int suggestIndex;
    private boolean suggestClosed, picking;
    private static List<Block> allBlocks;

    private final BuildScreen screen;
    private final Font font;
    private final int w;
    private final List<AbstractWidget> widgets = new ArrayList<>();
    private final EditBox searchBox;
    private final Button ores, chests, clear, outline, useForFill, help;
    private final MultiLineTextWidget details, status, empty;
    private final BlockList list;
    private List<Map.Entry<Block, Long>> counts = List.of();
    private int ticks;

    BlocksTab(BuildScreen screen, Font font, int panelW) {
        this.screen = screen;
        this.font = font;
        this.w = panelW - 12;
        int third = (w - 2 * GAP) / 3;
        searchBox = new EditBox(font, 0, 0, w, ROW, Component.literal("Search blocks"));
        searchBox.setMaxLength(60);
        searchBox.setValue(search);
        searchBox.setHint(Component.literal("Search blocks…").withStyle(ChatFormatting.DARK_GRAY));
        searchBox.setResponder(v -> {
            search = v;
            rebuildList();
            if (picking) return;
            suggestClosed = false;
            suggest();
        });
        ores = Button.builder(Component.literal("Ores"), b -> preset(BlocksTab::isOre)).width(third)
                .tooltip(Tooltip.create(Component.literal("Outline every ore (and ancient debris) around you."))).build();
        chests = Button.builder(Component.literal("Chests"), b -> preset(BlocksTab::isLoot)).width(third)
                .tooltip(Tooltip.create(Component.literal("Outline chests, barrels, shulker boxes, spawners and vaults."))).build();
        clear = Button.builder(Component.literal("Clear"), b -> {
            ClientBuild.outlined.clear();
            rebuildList();
        }).width(third).tooltip(Tooltip.create(Component.literal("Stop outlining everything."))).build();
        list = new BlockList(Minecraft.getInstance(), w, 60, 0);
        empty = new MultiLineTextWidget(Component.literal("No blocks match.").withStyle(ChatFormatting.GRAY), font).setMaxWidth(w - 8);
        details = new MultiLineTextWidget(Component.empty(), font).setMaxWidth(w);
        int half = (w - ROW - 2 * GAP) / 2;
        outline = Button.builder(Component.literal("Outline"), b -> toggle(selectedBlock)).width(half).build();
        useForFill = Button.builder(Component.literal("Use for Fill"), b -> useForFill()).width(half)
                .tooltip(Tooltip.create(Component.literal("Makes this the block for Build → Fill → Block."))).build();
        help = Button.builder(Component.literal("?"), b -> screen.openHelp())
                .tooltip(Tooltip.create(Component.literal("Help: all the controls"))).width(ROW).build();
        status = new MultiLineTextWidget(Component.empty(), font).setMaxWidth(w);
        widgets.addAll(List.of(searchBox, ores, chests, clear, list, empty, details, outline, useForFill, help, status));
        recount();
    }

    @Override
    public Component getTabTitle() {
        return Component.translatable("mcbuildit.tab.blocks");
    }

    @Override
    public void visitChildren(java.util.function.Consumer<AbstractWidget> v) {
        widgets.forEach(v);
    }

    @Override
    public void doLayout(ScreenRectangle area) {
        int x = area.left() + 6, top = area.top() + 4, third = (w - 2 * GAP) / 3;
        searchBox.setPosition(x, top);
        ores.setPosition(x, top + ROW + GAP);
        chests.setPosition(x + third + GAP, top + ROW + GAP);
        clear.setPosition(x + 2 * (third + GAP), top + ROW + GAP);
        int listTop = top + 2 * (ROW + GAP) + 2;
        int bottom = area.bottom() - screen.hintHeight();
        int y = bottom - 22;
        status.setPosition(x, y);
        y -= ROW + GAP;
        outline.setPosition(x, y);
        useForFill.setPosition(x + outline.getWidth() + GAP, y);
        help.setPosition(x + w - ROW, y);
        y -= 32;
        details.setPosition(x, y);
        list.setRectangle(w, Math.max(ITEM_H, y - GAP - listTop), x, listTop);
        list.setScrollAmount(list.getScrollAmount());
        empty.setPosition(x + 4, listTop + 6);
    }

    // ---- data ----

    static String id(Block b) {
        return BuiltInRegistries.BLOCK.getKey(b).toString();
    }

    static boolean isOre(Block b) {
        String id = id(b);
        return id.endsWith("_ore") || id.equals("minecraft:ancient_debris");
    }

    static boolean isLoot(Block b) {
        String id = id(b);
        return id.endsWith("chest") || id.endsWith("barrel") || id.endsWith("shulker_box") || id.endsWith("spawner") || id.endsWith(":vault");
    }

    void recount() {
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null || mc.player == null) return;
        List<Map.Entry<Block, Long>> c = new ArrayList<>(BlockOutlines.count(mc.level, mc.player.blockPosition()).entrySet());
        c.sort((a, b) -> b.getValue().equals(a.getValue()) ? a.getKey().getName().getString().compareTo(b.getKey().getName().getString())
                : Long.compare(b.getValue(), a.getValue()));
        counts = c;
        rebuildList();
    }

    private void rebuildList() {
        String q = search.trim().toLowerCase(Locale.ROOT);
        List<Map.Entry<Block, Long>> shown = new ArrayList<>();
        java.util.Set<Block> near = new java.util.HashSet<>();
        for (Map.Entry<Block, Long> e : counts) {
            near.add(e.getKey());
            if (matches(e.getKey(), q)) shown.add(e);
        }
        for (Block b : picked) if (!near.contains(b) && matches(b, q)) shown.add(Map.entry(b, 0L));
        double scroll = list.getScrollAmount();
        list.set(shown);
        BlockList.Entry sel = null;
        for (BlockList.Entry e : list.children()) if (e.block == selectedBlock) sel = e;
        list.setSelectedQuietly(sel);
        list.setScrollAmount(scroll);
        empty.visible = shown.isEmpty();
        refresh();
    }

    static boolean matches(Block b, String q) {
        return q.isEmpty() || b.getName().getString().toLowerCase(Locale.ROOT).contains(q) || id(b).contains(q.replace(' ', '_'));
    }

    // ---- type-ahead ----

    /** Every block in the game, including other mods' (built once). */
    private static List<Block> allBlocks() {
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
     * Ranks matches for the search: blocks near you first, then names that start with it, then
     * names (or ids) that contain it, alphabetically within each.
     */
    static List<Block> rank(String query, java.util.Set<Block> near, List<Block> pool, int max) {
        String q = query.trim().toLowerCase(Locale.ROOT);
        if (q.isEmpty()) return List.of();
        String qid = q.replace(' ', '_');
        record Hit(Block b, int score, String name) {}
        List<Hit> hits = new ArrayList<>();
        for (Block b : pool) {
            String name = b.getName().getString(), lower = name.toLowerCase(Locale.ROOT);
            String path = BuiltInRegistries.BLOCK.getKey(b).getPath();
            int score;
            if (lower.startsWith(q) || path.startsWith(qid)) score = 1;
            else if (lower.contains(" " + q) || path.contains("_" + qid)) score = 2;
            else if (lower.contains(q) || path.contains(qid)) score = 3;
            else continue;
            if (near.contains(b)) score -= 10;
            hits.add(new Hit(b, score, name));
        }
        hits.sort(Comparator.<Hit>comparingInt(Hit::score).thenComparingInt(h -> h.name().length()).thenComparing(Hit::name));
        List<Block> out = new ArrayList<>();
        for (int i = 0; i < Math.min(max, hits.size()); i++) out.add(hits.get(i).b());
        return out;
    }

    private void suggest() {
        java.util.Set<Block> near = new java.util.HashSet<>();
        for (Map.Entry<Block, Long> e : counts) near.add(e.getKey());
        List<Block> r = rank(search, near, allBlocks(), SUGGEST_MAX);
        // Nothing to suggest once the box holds exactly the one match.
        if (r.size() == 1 && r.get(0).getName().getString().equalsIgnoreCase(search.trim())) r = List.of();
        suggestions = r;
        suggestIndex = 0;
    }

    private boolean suggestShowing() {
        return searchBox.isFocused() && !suggestClosed && !suggestions.isEmpty();
    }

    /** Picks a suggestion: lists it (count 0 if it isn't near you), selects it and shows just it. */
    void pick(Block b) {
        if (countOf(b) == 0) picked.add(b);
        selectedBlock = b;
        picking = true;
        searchBox.setValue(b.getName().getString());
        picking = false;
        suggestClosed = true;
        suggestions = List.of();
        rebuildList();
        for (BlockList.Entry e : list.children()) if (e.block == b) list.setSelectedQuietly(e);
        refresh();
    }

    /** Up / Down move through the suggestions; Enter or Tab picks; Esc closes them. */
    boolean suggestKey(int key) {
        if (!suggestShowing()) return false;
        switch (key) {
            case org.lwjgl.glfw.GLFW.GLFW_KEY_DOWN -> suggestIndex = (suggestIndex + 1) % suggestions.size();
            case org.lwjgl.glfw.GLFW.GLFW_KEY_UP -> suggestIndex = Math.floorMod(suggestIndex - 1, suggestions.size());
            case org.lwjgl.glfw.GLFW.GLFW_KEY_ENTER, org.lwjgl.glfw.GLFW.GLFW_KEY_KP_ENTER, org.lwjgl.glfw.GLFW.GLFW_KEY_TAB ->
                    pick(suggestions.get(suggestIndex));
            case org.lwjgl.glfw.GLFW.GLFW_KEY_ESCAPE -> suggestClosed = true;
            default -> { return false; }
        }
        return true;
    }

    boolean suggestClick(double mx, double my) {
        if (!suggestShowing()) return false;
        int x = searchBox.getX(), y = searchBox.getY() + ROW;
        if (mx < x || mx >= x + w || my < y || my >= y + suggestions.size() * SUGGEST_H) return false;
        pick(suggestions.get((int) (my - y) / SUGGEST_H));
        return true;
    }

    /** Drawn by the screen after everything else, so it sits over the list. */
    void renderSuggestions(GuiGraphics g, int mx, int my) {
        if (!suggestShowing()) return;
        int x = searchBox.getX(), y = searchBox.getY() + ROW, h = suggestions.size() * SUGGEST_H;
        g.pose().pushPose();
        g.pose().translate(0, 0, 400);
        g.fill(x, y, x + w, y + h + 2, 0xFFA0A0A0);
        g.fill(x + 1, y, x + w - 1, y + h + 1, 0xFF101010);
        for (int i = 0; i < suggestions.size(); i++) {
            Block b = suggestions.get(i);
            int ry = y + i * SUGGEST_H;
            boolean hover = mx >= x && mx < x + w && my >= ry && my < ry + SUGGEST_H;
            if (i == suggestIndex || hover) g.fill(x + 1, ry, x + w - 1, ry + SUGGEST_H, i == suggestIndex ? 0xFF3A3A5A : 0xFF2A2A2A);
            ItemStack icon = new ItemStack(b.asItem());
            if (!icon.is(Items.AIR)) g.renderItem(icon, x + 2, ry + 1);
            else {
                g.fill(x + 4, ry + 3, x + 16, ry + 15, 0xFF000000);
                g.fill(x + 5, ry + 4, x + 15, ry + 14, BlockOutlines.swatch(b));
            }
            long n = countOf(b);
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

    /** For the dev self-test: types into the search box (focused, as if typing). */
    void typeForTest(String text) {
        screen.setFocused(searchBox);
        searchBox.setFocused(true);
        searchBox.setValue(text);
    }

    List<Block> suggestionsForTest() {
        return suggestShowing() ? suggestions : List.of();
    }

    List<Block> shownForTest() {
        List<Block> out = new ArrayList<>();
        for (BlockList.Entry e : list.children()) out.add(e.block);
        return out;
    }

    private void preset(java.util.function.Predicate<Block> which) {
        int n = 0;
        for (Map.Entry<Block, Long> e : counts) {
            if (which.test(e.getKey()) && ClientBuild.outlined.add(e.getKey())) n++;
        }
        if (n == 0) say("None of those around you.", false);
        rebuildList();
    }

    void toggle(Block b) {
        if (b == null) return;
        if (!ClientBuild.outlined.remove(b)) ClientBuild.outlined.add(b);
        refresh();
    }

    private void useForFill() {
        if (selectedBlock == null) return;
        String id = id(selectedBlock);
        ClientBuild.fillBlock = id.startsWith("minecraft:") ? id.substring(10) : id;
        ClientBuild.section = ClientBuild.Section.FILL;
        ClientBuild.fillKind = ClientBuild.FillKind.BLOCK;
        say("Fill → Block will use " + selectedBlock.getName().getString() + ".", true);
        screen.showBuildTab();
    }

    private void say(String text, boolean ok) {
        ClientBuild.status = text;
        ClientBuild.statusOk = ok;
        refresh();
    }

    void refresh() {
        Block b = selectedBlock;
        outline.active = b != null;
        useForFill.active = b != null;
        outline.setMessage(Component.literal(b != null && ClientBuild.outlined.contains(b) ? "Outline: ON" : "Outline: OFF"));
        String head;
        if (b == null) head = "Tick a block to outline it through walls.";
        else head = b.getName().getString() + " · " + String.format("%,d", countOf(b)) + " around you";
        String sub = ClientBuild.outlined.isEmpty() ? "Counts: the " + (2 * BlockOutlines.COUNT_RADIUS + 1) + "×"
                + (2 * BlockOutlines.COUNT_RADIUS + 1) + " chunks around you."
                : "Outlining " + (BlockOutlines.found > BlockOutlines.MAX_BOXES ? "the nearest " + String.format("%,d", BlockOutlines.MAX_BOXES)
                        + " of " + String.format("%,d", BlockOutlines.found) : String.format("%,d", BlockOutlines.found))
                        + " (" + ClientBuild.outlined.size() + " type" + (ClientBuild.outlined.size() == 1 ? "" : "s") + ").";
        details.setMessage(Component.literal(head + "\n").withStyle(b == null ? ChatFormatting.GRAY : ChatFormatting.WHITE)
                .append(Component.literal(sub).withStyle(ChatFormatting.GRAY)));
        status.setMessage(Component.literal(ClientBuild.busy ? "Working…" : ClientBuild.status)
                .withStyle(ClientBuild.busy ? ChatFormatting.GRAY : ClientBuild.statusOk ? ChatFormatting.GREEN : ChatFormatting.RED));
    }

    private long countOf(Block b) {
        for (Map.Entry<Block, Long> e : counts) if (e.getKey() == b) return e.getValue();
        return 0;
    }

    void tick() {
        ticks++;
        if (ticks % 10 == 0) refresh();
        if (ticks % 60 == 0) recount();
    }

    boolean typing() {
        return searchBox.isFocused();
    }

    // ---- the list ----

    final class BlockList extends ObjectSelectionList<BlockList.Entry> {
        BlockList(Minecraft mc, int width, int height, int y) {
            super(mc, width, height, y, ITEM_H);
        }

        void set(List<Map.Entry<Block, Long>> es) {
            replaceEntries(es.stream().map(e -> new Entry(e.getKey(), e.getValue())).toList());
        }

        void setSelectedQuietly(Entry e) {
            super.setSelected(e);
        }

        @Override
        public int getRowWidth() {
            return width - 14;
        }

        @Override
        protected int getScrollbarPosition() {
            return getRight() - 6;
        }

        @Override
        public void setSelected(Entry e) {
            super.setSelected(e);
            selectedBlock = e == null ? null : e.block;
            refresh();
        }

        final class Entry extends ObjectSelectionList.Entry<Entry> {
            final Block block;
            final long count;
            private final ItemStack icon;

            Entry(Block block, long count) {
                this.block = block;
                this.count = count;
                ItemStack s = new ItemStack(block.asItem());
                this.icon = s.is(Items.AIR) ? null : s;
            }

            @Override
            public Component getNarration() {
                return block.getName();
            }

            @Override
            public void render(GuiGraphics g, int index, int top, int left, int width, int height, int mx, int my, boolean hover, float pt) {
                boolean on = ClientBuild.outlined.contains(block);
                // Tick box.
                int bx = left + 1, by = top + 4;
                g.fill(bx, by, bx + 11, by + 11, 0xFFA0A0A0);
                g.fill(bx + 1, by + 1, bx + 10, by + 10, 0xFF000000);
                if (on) g.drawString(font, "✔", bx + 2, by + 2, 0xFF55FF55);
                int ix = left + CHECK_W + 1;
                if (icon != null) g.renderItem(icon, ix, top + 2);
                else {
                    g.fill(ix + 2, top + 4, ix + 14, top + 16, 0xFF000000);
                    g.fill(ix + 3, top + 5, ix + 13, top + 15, BlockOutlines.swatch(block));
                }
                String c = String.format("%,d", count);
                int cw = font.width(c);
                g.drawString(font, c, left + width - cw - 2, top + 6, 0xFF909090);
                int tx = ix + 20;
                g.drawString(font, font.plainSubstrByWidth(block.getName().getString(), left + width - cw - 6 - tx), tx, top + 6,
                        on ? 0xFF55FF55 : 0xFFFFFFFF);
            }

            @Override
            public boolean mouseClicked(double mx, double my, int button) {
                if (mx < getRowLeft() + CHECK_W) toggle(block);
                return true;
            }
        }
    }
}
