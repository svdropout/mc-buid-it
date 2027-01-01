package com.rustybuildit.client;

import com.rustybuildit.Network;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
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
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Mth;
import net.neoforged.neoforge.network.PacketDistributor;

/**
 * The Places tab: the world spawn, players, your bed, where you last died, structures and
 * dungeons found so far (recorded as chunks load), and your saved spots, nearest first, with
 * distance and direction. Fly there teleports you.
 */
final class PlacesTab implements Tab {
    private static final int GAP = 4, ROW = 20, ITEM_H = 24;

    /** id, label, glyph, colour: the website's landmark categories plus spots, bed and death. */
    record Category(String id, String label, String glyph, int color) {}

    static final List<Category> CATEGORIES = List.of(
            new Category("selection", "Your selection", "#", 0xF0F0F0),
            new Category("spot", "Saved spots", "+", 0x55FF55),
            new Category("player", "Players", "P", 0xFFFFFF),
            new Category("spawn", "World spawn", "★", 0xFFD84A),
            new Category("bed", "Your bed", "b", 0xE04848),
            new Category("death", "Where you died", "x", 0xA0A0A0),
            new Category("fortress", "Nether fortresses", "F", 0xE0413A),
            new Category("stronghold", "Strongholds", "S", 0xB77CFF),
            new Category("monument", "Ocean monuments", "M", 0x3FD0C0),
            new Category("ancient_city", "Ancient cities", "A", 0x2FA6B8),
            new Category("dungeon", "Dungeons", "D", 0x9CC46A),
            new Category("village", "Villages", "V", 0xD9A066),
            new Category("trial_chambers", "Trial chambers", "T", 0xE08A3C),
            new Category("mansion", "Woodland mansions", "W", 0x8A5A3A),
            new Category("temple", "Temples & huts", "t", 0xE6D38A),
            new Category("outpost", "Pillager outposts", "O", 0xA0A0A0),
            new Category("bastion", "Bastion remnants", "B", 0x6A5A6A),
            new Category("end_city", "End cities", "E", 0xD8B0E0),
            new Category("ruined_portal", "Ruined portals", "r", 0x7A4AD0),
            new Category("ocean", "Shipwrecks & ruins", "w", 0x5A8AD0),
            new Category("mineshaft", "Mineshafts", "m", 0xA08050),
            new Category("other", "Other structures", "•", 0xCCCCCC));
    static final Map<String, Category> CATEGORY = new LinkedHashMap<>();
    static {
        for (Category c : CATEGORIES) CATEGORY.put(c.id(), c);
    }

    record Place(String cat, String title, String detail, String dim, int x, int y, int z, Spots.Spot spot) {}

    /** Which category is shown ("" = all). Kept while the game runs. */
    static String filter = "";
    static String selectedKey;

    private final BuildScreen screen;
    private final Font font;
    private final int w;
    private final List<AbstractWidget> widgets = new ArrayList<>();
    private final EditBox name;
    private final Button saveSpot, show, fly, delete, help;
    private final MultiLineTextWidget details, status, empty;
    private final PlaceList list;
    private List<Place> places = new ArrayList<>();
    private boolean confirmDelete;
    private int ticks;
    private com.rustybuildit.edit.Box shownSelection;

    PlacesTab(BuildScreen screen, Font font, int panelW) {
        this.screen = screen;
        this.font = font;
        this.w = panelW - 12;
        int third = (w - 2 * GAP) / 3;
        name = new EditBox(font, 0, 0, w - third - GAP, ROW, Component.literal("Spot name"));
        name.setMaxLength(80);
        name.setHint(Component.literal("Name this spot").withStyle(ChatFormatting.DARK_GRAY));
        saveSpot = Button.builder(Component.literal("Save spot"), b -> saveSpot()).width(third)
                .tooltip(Tooltip.create(Component.literal("Saves where you are now, for this world."))).build();
        show = Button.builder(Component.empty(), b -> cycleFilter()).width(w)
                .tooltip(Tooltip.create(Component.literal("Click to show one kind of place (Shift-click goes back)."))).build();
        list = new PlaceList(Minecraft.getInstance(), w, 60, 0);
        empty = new MultiLineTextWidget(Component.literal(
                "Nothing here yet. Structures and dungeons are added as you fly near them.").withStyle(ChatFormatting.GRAY), font)
                .setMaxWidth(w - 8);
        details = new MultiLineTextWidget(Component.empty(), font).setMaxWidth(w);
        fly = Button.builder(Component.literal("Fly there"), b -> flySelected()).width(w - third - ROW - 2 * GAP).build();
        delete = Button.builder(Component.literal("Delete"), b -> deleteSelected()).width(third)
                .tooltip(Tooltip.create(Component.literal("Deletes a saved spot."))).build();
        help = Button.builder(Component.literal("?"), b -> screen.openHelp())
                .tooltip(Tooltip.create(Component.literal("Help: all the controls"))).width(ROW).build();
        status = new MultiLineTextWidget(Component.empty(), font).setMaxWidth(w);
        widgets.addAll(List.of(name, saveSpot, show, list, empty, details, fly, delete, help, status));
        setPlaces(ClientBuild.places);
        request();
    }

    @Override
    public Component getTabTitle() {
        return Component.translatable("rustybuildit.tab.places");
    }

    @Override
    public void visitChildren(java.util.function.Consumer<AbstractWidget> v) {
        widgets.forEach(v);
    }

    @Override
    public void doLayout(ScreenRectangle area) {
        int x = area.left() + 6, top = area.top() + 4, third = (w - 2 * GAP) / 3;
        name.setPosition(x, top);
        saveSpot.setPosition(x + w - third, top);
        show.setPosition(x, top + ROW + GAP);
        int listTop = top + 2 * (ROW + GAP) + 2;
        int bottom = area.bottom() - screen.hintHeight();
        int y = bottom - 22;
        status.setPosition(x, y);
        y -= ROW + GAP;
        fly.setPosition(x, y);
        delete.setPosition(x + fly.getWidth() + GAP, y);
        help.setPosition(x + w - ROW, y);
        y -= 32;
        details.setPosition(x, y);
        int listBottom = y - GAP;
        list.setRectangle(w, Math.max(ITEM_H, listBottom - listTop), x, listTop);
        list.setScrollAmount(list.getScrollAmount());
        empty.setPosition(x + 4, listTop + 6);
    }

    // ---- data ----

    /** Asks the server for the current list (quietly: no "Working…"). */
    static void request() {
        CompoundTag t = new CompoundTag();
        PacketDistributor.sendToServer(new Network.EditRequest("places", t));
    }

    void setPlaces(ListTag tag) {
        List<Place> out = new ArrayList<>();
        for (Spots.Spot s : Spots.list()) out.add(new Place("spot", s.name(), "Saved spot", s.dim(), s.x(), s.y(), s.z(), s));
        if (tag != null) {
            for (int i = 0; i < tag.size(); i++) {
                CompoundTag t = tag.getCompound(i);
                out.add(new Place(t.getString("cat"), t.getString("title"), t.contains("detail") ? t.getString("detail") : null,
                        t.getString("dim"), t.getInt("x"), t.getInt("y"), t.getInt("z"), null));
            }
        }
        places = out;
        if (!filter.isEmpty() && counts().getOrDefault(filter, 0) == 0) filter = "";
        rebuildList();
    }

    /** The current selection as a place (its clicked corner), or null. */
    static Place selectionPlace() {
        var s = ClientBuild.selection;
        if (s == null || ClientBuild.selectionDim == null) return null;
        var c = ClientBuild.anchorOf(s, ClientBuild.facing);
        int[] d = s.relDims(ClientBuild.facing);
        return new Place("selection", "Your selection", d[0] + " × " + d[1] + " × " + d[2], ClientBuild.selectionDim,
                c.getX(), c.getY(), c.getZ(), null);
    }

    private Map<String, Integer> counts() {
        Map<String, Integer> c = new LinkedHashMap<>();
        for (Place p : places) c.merge(p.cat(), 1, Integer::sum);
        return c;
    }

    private void cycleFilter() {
        Map<String, Integer> c = counts();
        List<String> order = new ArrayList<>();
        order.add("");
        for (Category cat : CATEGORIES) if (c.containsKey(cat.id())) order.add(cat.id());
        int i = order.indexOf(filter);
        filter = order.get(Math.floorMod(i + (Screen.hasShiftDown() ? -1 : 1), order.size()));
        rebuildList();
    }

    static String key(Place p) {
        return p.cat() + "|" + p.dim() + "|" + p.x() + "," + p.y() + "," + p.z() + "|" + p.title();
    }

    private void rebuildList() {
        Minecraft mc = Minecraft.getInstance();
        String here = mc.level == null ? "" : mc.level.dimension().location().toString();
        double px = mc.player == null ? 0 : mc.player.getX(), pz = mc.player == null ? 0 : mc.player.getZ();
        List<Place> shown = new ArrayList<>();
        for (Place p : places) if (filter.isEmpty() || p.cat().equals(filter)) shown.add(p);
        shown.sort(Comparator.<Place>comparingInt(p -> p.dim().equals(here) ? 0 : 1)
                .thenComparingDouble(p -> p.dim().equals(here) ? Math.hypot(p.x() + 0.5 - px, p.z() + 0.5 - pz) : 0)
                .thenComparing(Place::dim).thenComparing(Place::title));
        // Pinned first: the selection, to fly back to it after wandering off.
        shownSelection = ClientBuild.selection;
        Place sel0 = selectionPlace();
        if (sel0 != null && filter.isEmpty()) shown.add(0, sel0);
        double scroll = list.getScrollAmount();
        list.set(shown.subList(0, Math.min(shown.size(), 500)));
        PlaceList.Entry sel = null;
        for (PlaceList.Entry e : list.children()) if (key(e.place).equals(selectedKey)) sel = e;
        list.setSelectedQuietly(sel);
        list.setScrollAmount(scroll);
        empty.visible = shown.isEmpty();
        Category c = CATEGORY.get(filter);
        show.setMessage(Component.literal("Show: " + (c == null ? "Everything (" + places.size() + ")" : c.label() + " (" + counts().get(filter) + ")")));
        refresh();
    }

    // ---- actions ----

    private void saveSpot() {
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null) return;
        String n = name.getValue().trim();
        if (n.isEmpty()) n = "Spot " + (Spots.list().size() + 1);
        var b = mc.player.blockPosition();
        Spots.Spot s = new Spots.Spot(n, mc.level.dimension().location().toString(), b.getX(), b.getY(), b.getZ());
        try {
            Spots.add(s);
            say("Saved \"" + n + "\" at " + b.getX() + " " + b.getY() + " " + b.getZ() + ".", true);
            name.setValue("");
            selectedKey = key(new Place("spot", s.name(), "Saved spot", s.dim(), s.x(), s.y(), s.z(), s));
            filter = "";
        } catch (Exception e) {
            say("Couldn't save the spot: " + e.getMessage(), false);
        }
        setPlaces(ClientBuild.places);
    }

    private Place selected() {
        PlaceList.Entry e = list.getSelected();
        return e == null ? null : e.place;
    }

    private void flySelected() {
        Place p = selected();
        if (p == null) return;
        if (p.cat().equals("selection")) {
            ClientBuild.flyToSelection();
            return;
        }
        CompoundTag t = new CompoundTag();
        t.putString("dim", p.dim());
        t.putInt("x", p.x());
        t.putInt("y", p.y());
        t.putInt("z", p.z());
        t.putString("title", p.title());
        ClientBuild.send("teleport", t);
    }

    private void deleteSelected() {
        Place p = selected();
        if (p == null || p.spot() == null) return;
        if (!confirmDelete) {
            confirmDelete = true;
            refresh();
            return;
        }
        confirmDelete = false;
        try {
            Spots.remove(p.spot());
            say("Deleted \"" + p.title() + "\".", true);
        } catch (Exception e) {
            say("Couldn't delete the spot: " + e.getMessage(), false);
        }
        selectedKey = null;
        setPlaces(ClientBuild.places);
    }

    private void say(String text, boolean ok) {
        ClientBuild.status = text;
        ClientBuild.statusOk = ok;
        refresh();
    }

    void refresh() {
        Place p = selected();
        fly.active = p != null && !ClientBuild.busy;
        delete.active = p != null && p.spot() != null;
        delete.setMessage(Component.literal(confirmDelete ? "Really?" : "Delete")
                .withStyle(confirmDelete ? ChatFormatting.RED : ChatFormatting.RESET));
        details.setMessage(p == null ? Component.literal("Pick a place to see the way there.").withStyle(ChatFormatting.GRAY)
                : Component.literal(directions(p)));
        status.setMessage(Component.literal(ClientBuild.busy ? "Working…" : ClientBuild.status)
                .withStyle(ClientBuild.busy ? ChatFormatting.GRAY : ClientBuild.statusOk ? ChatFormatting.GREEN : ChatFormatting.RED));
    }

    void tick() {
        // Live directions as you fly; a fresh list (player positions) every 5 seconds.
        if (ClientBuild.selection != shownSelection) rebuildList();
        if (++ticks % 10 == 0) refresh();
        if (ticks % 100 == 0) request();
    }

    boolean typing() {
        return name.isFocused();
    }

    // ---- directions ----

    private static final String[] COMPASS = {"north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"};
    private static final String[] SHORT = {"N", "NE", "E", "SE", "S", "SW", "W", "NW"};
    private static final String[] ARROWS = {"↑", "↗", "→", "↘", "↓", "↙", "←", "↖"};

    /** Compass bearing (0 = north, 90 = east) from the player to a place. */
    static double bearing(double dx, double dz) {
        return Math.toDegrees(Math.atan2(dx, -dz));
    }

    static int octant(double deg) {
        return Math.floorMod(Math.round((float) (deg / 45)), 8);
    }

    static String dimName(String dim) {
        return switch (dim) {
            case "minecraft:overworld" -> "Overworld";
            case "minecraft:the_nether" -> "Nether";
            case "minecraft:the_end" -> "The End";
            default -> dim;
        };
    }

    static String directions(Place p) {
        Minecraft mc = Minecraft.getInstance();
        String where = p.x() + ", " + p.y() + ", " + p.z() + " · " + dimName(p.dim());
        if (mc.player == null) return where;
        if (!p.dim().equals(mc.level.dimension().location().toString())) {
            return where + "\nIn another dimension: Fly there takes you straight to it.";
        }
        double dx = p.x() + 0.5 - mc.player.getX(), dz = p.z() + 0.5 - mc.player.getZ();
        long d = Math.round(Math.hypot(dx, dz));
        int dy = p.y() - Mth.floor(mc.player.getY());
        String vert = dy == 0 ? "" : ", " + Math.abs(dy) + " block" + (Math.abs(dy) == 1 ? "" : "s") + (dy > 0 ? " up" : " down");
        return where + "\n" + (d < 1 ? "You're here" + vert : String.format("%,d", d) + " m " + COMPASS[octant(bearing(dx, dz))] + vert) + ".";
    }

    // ---- the list ----

    final class PlaceList extends ObjectSelectionList<PlaceList.Entry> {
        PlaceList(Minecraft mc, int width, int height, int y) {
            super(mc, width, height, y, ITEM_H);
        }

        void set(List<Place> ps) {
            replaceEntries(ps.stream().map(Entry::new).toList());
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
            boolean changed = e != getSelected();
            super.setSelected(e);
            selectedKey = e == null ? null : key(e.place);
            if (changed) {
                confirmDelete = false;
                refresh();
            }
        }

        final class Entry extends ObjectSelectionList.Entry<Entry> {
            final Place place;

            Entry(Place place) {
                this.place = place;
            }

            @Override
            public Component getNarration() {
                return Component.literal(place.title());
            }

            @Override
            public void render(GuiGraphics g, int index, int top, int left, int width, int height, int mx, int my, boolean hover, float pt) {
                Category c = CATEGORY.getOrDefault(place.cat(), CATEGORY.get("other"));
                g.fill(left + 1, top + 3, left + 15, top + 17, 0xFF000000 | c.color());
                g.drawCenteredString(font, c.glyph(), left + 8, top + 6, 0xFF202020);
                Minecraft mc = Minecraft.getInstance();
                boolean here = mc.level != null && place.dim().equals(mc.level.dimension().location().toString());
                // Right: distance and an arrow pointing the way (relative to where you're facing).
                String right;
                if (here && mc.player != null) {
                    double dx = place.x() + 0.5 - mc.player.getX(), dz = place.z() + 0.5 - mc.player.getZ();
                    double b = bearing(dx, dz);
                    double rel = b - (mc.player.getYRot() + 180);
                    long d = Math.round(Math.hypot(dx, dz));
                    right = (d >= 10000 ? (d / 1000) + "k" : String.valueOf(d)) + "m " + SHORT[octant(b)] + " " + ARROWS[octant(rel)];
                } else {
                    right = dimName(place.dim());
                }
                int rw = font.width(right);
                g.drawString(font, right, left + width - rw - 2, top + 2, here ? 0xFFFFFFFF : 0xFFB0A0FF);
                int tx = left + 19, tw = width - 19 - rw - 6;
                g.drawString(font, font.plainSubstrByWidth(place.title(), tw), tx, top + 2, 0xFFFFFFFF);
                String sub = (place.detail() != null ? place.detail() + " · " : "") + place.x() + ", " + place.y() + ", " + place.z();
                g.drawString(font, font.plainSubstrByWidth(sub, width - 21), tx, top + 12, 0xFF909090);
            }

            @Override
            public boolean mouseClicked(double mx, double my, int button) {
                return true;
            }
        }
    }
}
