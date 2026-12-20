package com.mcbuildit.client;

import com.mcbuildit.library.LibraryStore;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.ChatFormatting;
import net.minecraft.Util;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.CycleButton;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.components.MultiLineTextWidget;
import net.minecraft.client.gui.components.ObjectSelectionList;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.components.tabs.Tab;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;

/**
 * The Library tab: saved builds, shared by every Minecraft instance (~/.mcbuildit/library) and
 * compatible with the website's library backups. Save the selection, pick an item, and Place
 * puts it at the selection's corner (gold outline), growing the way the selection does.
 */
final class LibraryTab implements Tab {
    private static final int GAP = 4, ROW = 20, ITEM_H = 24;

    private final BuildScreen screen;
    private final Font font;
    private final int w;
    private final List<AbstractWidget> widgets = new ArrayList<>();
    private Button help;
    private final EditBox name;
    private final Button saveSel, saveClip, rename, place, delete, exportAll;
    /** Set when a save was tried with no name: the field's hint turns red until you type. */
    private boolean needName;
    private final CycleButton<Integer> rotate, flip;
    private final CycleButton<Boolean> skipAir;
    private final MultiLineTextWidget status, empty;
    private final ItemList list;
    private boolean confirmDelete;

    LibraryTab(BuildScreen screen, Font font, int panelW) {
        this.screen = screen;
        this.font = font;
        this.w = panelW - 12;
        int half = (w - GAP) / 2;
        name = new EditBox(font, 0, 0, w, ROW, Component.literal("Name"));
        name.setMaxLength(120);
        setHint();
        name.setResponder(v -> {
            if (needName && !v.isEmpty()) {
                needName = false;
                setHint();
            }
        });
        saveSel = Button.builder(Component.literal("Save Selection"), b -> save("lib_save")).width(half).build();
        saveClip = Button.builder(Component.literal("Save Clipboard"), b -> save("lib_save_clip")).width(half).build();
        rename = Button.builder(Component.literal("Rename"), b -> renameSelected()).width(half).build();
        rename.setTooltip(Tooltip.create(Component.literal("Gives the chosen item the name in the box.")));
        list = new ItemList(Minecraft.getInstance(), w, 60, 0);
        empty = new MultiLineTextWidget(Component.literal(
                "Nothing saved yet. Type a name and press Save Selection or Save Clipboard, or drop a library .zip from the website on this window.")
                .withStyle(ChatFormatting.GRAY), font).setMaxWidth(w - 8);
        rotate = CycleButton.<Integer>builder(v -> Component.literal(v + "°")).withValues(0, 90, 180, 270)
                .withInitialValue(Math.floorMod(ClientBuild.libTurns, 4) * 90)
                .create(0, 0, half, ROW, Component.literal("Rotate"), (b, v) -> { ClientBuild.libTurns = v / 90; });
        skipAir = CycleButton.onOffBuilder(ClientBuild.libSkipAir).create(0, 0, half, ROW, Component.literal("Skip air"),
                (b, v) -> ClientBuild.libSkipAir = v);
        skipAir.setTooltip(Tooltip.create(Component.literal("On: air in the item doesn't replace blocks that are already there.")));
        String[] flips = {"None", "E–W", "N–S", "Both"};
        flip = CycleButton.<Integer>builder(v -> Component.literal(flips[v])).withValues(0, 1, 2, 3)
                .withInitialValue((ClientBuild.libFlipX ? 1 : 0) + (ClientBuild.libFlipZ ? 2 : 0))
                .create(0, 0, half, ROW, Component.literal("Flip"), (b, v) -> {
                    ClientBuild.libFlipX = (v & 1) != 0;
                    ClientBuild.libFlipZ = (v & 2) != 0;
                });
        flip.setTooltip(Tooltip.create(Component.literal("Mirror east–west, north–south, or both.")));
        place = Button.builder(Component.literal("Place at the selection"), b -> placeSelected()).width(w - ROW - GAP).build();
        help = Button.builder(Component.literal("?"), b -> screen.openHelp())
                .tooltip(net.minecraft.client.gui.components.Tooltip.create(Component.literal("Help: all the controls"))).width(ROW).build();
        delete = Button.builder(Component.literal("Delete"), b -> deleteSelected()).width(half).build();
        exportAll = Button.builder(Component.literal("Export all"), b -> export()).width(half).build();
        exportAll.setTooltip(Tooltip.create(Component.literal(
                "Saves the whole library as a .zip the website can import, and opens its folder.")));
        status = new MultiLineTextWidget(Component.empty(), font).setMaxWidth(w);
        widgets.addAll(List.of(saveSel, saveClip, name, rename, delete, list, empty, rotate, flip, skipAir, exportAll, place, help, status));
        reload();
    }

    @Override
    public Component getTabTitle() {
        return Component.translatable("mcbuildit.tab.library");
    }

    @Override
    public void visitChildren(java.util.function.Consumer<AbstractWidget> v) {
        widgets.forEach(v);
    }

    @Override
    public void doLayout(ScreenRectangle area) {
        int x = area.left() + 6, half = (w - GAP) / 2, x2 = x + half + GAP;
        int top = area.top() + 4;
        saveSel.setPosition(x, top);
        saveClip.setPosition(x2, top);
        name.setPosition(x, top + ROW + GAP);
        rename.setPosition(x, top + 2 * (ROW + GAP));
        delete.setPosition(x2, top + 2 * (ROW + GAP));
        int listTop = top + 3 * (ROW + GAP) + 2;
        // From the bottom up: status, Place, Skip air / Export, Rotate / Flip.
        int bottom = area.bottom() - screen.hintHeight();
        int y = bottom - 22;
        status.setPosition(x, y);
        y -= ROW + GAP;
        place.setPosition(x, y);
        help.setPosition(x + w - ROW, y);
        y -= ROW + GAP;
        skipAir.setPosition(x, y);
        exportAll.setPosition(x2, y);
        y -= ROW + GAP;
        rotate.setPosition(x, y);
        flip.setPosition(x2, y);
        int listBottom = y - GAP - 2;
        list.setRectangle(w, Math.max(ITEM_H, listBottom - listTop), x, listTop);
        list.setScrollAmount(list.getScrollAmount()); // re-clamp
        empty.setPosition(x + 4, listTop + 6);
    }

    // ---- actions ----

    /** Save Selection (lib_save) or Save Clipboard (lib_save_clip), named from the field. */
    private void save(String op) {
        if (name.getValue().isBlank()) {
            needName = true;
            name.setValue("");
            setHint();
            return;
        }
        CompoundTag a = new CompoundTag();
        a.putString("name", name.getValue().trim());
        ClientBuild.send(op, a);
    }

    private void setHint() {
        name.setHint(needName
                ? Component.literal("Enter name of new library item").withStyle(ChatFormatting.RED)
                : Component.literal("Name").withStyle(ChatFormatting.DARK_GRAY));
    }

    /** For the dev self-test. */
    boolean needsNameForTest() {
        return needName;
    }

    /** For the dev self-test: types a name and presses Save Selection or Save Clipboard. */
    void saveForTest(String text, boolean clipboard) {
        name.setValue(text);
        save(clipboard ? "lib_save_clip" : "lib_save");
    }

    private void renameSelected() {
        LibraryStore.Item it = selected();
        if (it == null) return;
        try {
            LibraryStore.get().rename(it.id(), name.getValue());
            say("Renamed to \"" + name.getValue().trim() + "\".", true);
        } catch (Exception e) {
            say("Couldn't rename: " + e.getMessage(), false);
        }
        reload();
    }

    private void placeSelected() {
        LibraryStore.Item it = selected();
        if (it == null) return;
        CompoundTag a = new CompoundTag();
        a.putString("id", it.id());
        a.putInt("turns", ClientBuild.libTurns);
        a.putBoolean("flipX", ClientBuild.libFlipX);
        a.putBoolean("flipZ", ClientBuild.libFlipZ);
        a.putBoolean("skipAir", ClientBuild.libSkipAir);
        ClientBuild.send("lib_place", a);
    }

    private void deleteSelected() {
        LibraryStore.Item it = selected();
        if (it == null) return;
        if (!confirmDelete) {
            confirmDelete = true;
            refresh();
            return;
        }
        confirmDelete = false;
        try {
            LibraryStore.get().delete(it.id());
            ClientBuild.libSelected = null;
            say("Deleted \"" + it.name() + "\".", true);
        } catch (Exception e) {
            say("Couldn't delete: " + e.getMessage(), false);
        }
        reload();
    }

    private void export() {
        try {
            Path out = LibraryStore.get().export(null, "library");
            say("Exported " + LibraryStore.get().list().size() + " items to " + out.getFileName()
                    + ". Import it on the website under Library.", true);
            if (!Boolean.getBoolean("mcbuildit.selftest")) Util.getPlatform().openPath(out.getParent());
        } catch (Exception e) {
            say("Couldn't export: " + e.getMessage(), false);
        }
    }

    /** Imports dropped backup zips (from the website or the mod). */
    void importFiles(List<Path> paths) {
        int added = 0, skipped = 0;
        List<String> damaged = new ArrayList<>(), problems = new ArrayList<>();
        for (Path p : paths) {
            if (!p.getFileName().toString().toLowerCase().endsWith(".zip")) {
                problems.add(p.getFileName() + " isn't a .zip");
                continue;
            }
            try {
                LibraryStore.ImportResult r = LibraryStore.get().importZip(p);
                added += r.added();
                skipped += r.skipped();
                damaged.addAll(r.damaged());
            } catch (Exception e) {
                problems.add(e.getMessage());
            }
        }
        StringBuilder m = new StringBuilder("Imported " + added + " item" + (added == 1 ? "" : "s") + ".");
        if (skipped > 0) m.append(" ").append(skipped).append(" already in the library.");
        if (!damaged.isEmpty()) m.append(" Skipped damaged: ").append(String.join(", ", damaged)).append(".");
        if (!problems.isEmpty()) m.append(" ").append(String.join(" ", problems));
        say(m.toString(), problems.isEmpty() && damaged.isEmpty());
        reload();
    }

    private void say(String text, boolean ok) {
        ClientBuild.status = text;
        ClientBuild.statusOk = ok;
        refresh();
    }

    // ---- state ----

    private LibraryStore.Item selected() {
        ItemList.Entry e = list.getSelected();
        return e == null ? null : e.item;
    }

    /** Re-reads the library (after a save, import, rename or delete). */
    void reload() {
        List<LibraryStore.Item> items = LibraryStore.get().list();
        list.set(items);
        ItemList.Entry sel = null;
        for (ItemList.Entry e : list.children()) if (e.item.id().equals(ClientBuild.libSelected)) sel = e;
        list.setSelected(sel);
        if (sel != null) list.show(sel);
        empty.visible = items.isEmpty();
        refresh();
    }

    void refresh() {
        LibraryStore.Item it = selected();
        boolean idle = !ClientBuild.busy;
        boolean hasSel = ClientBuild.selection != null;
        boolean hasClip = ClientBuild.clipSize != null;
        saveSel.active = idle && hasSel;
        saveSel.setTooltip(Tooltip.create(Component.literal(hasSel
                ? "Saves the blocks in the selection (minus the empty space around it) as a new item, named from the box below."
                : "Select an area first.")));
        saveClip.active = idle && hasClip;
        saveClip.setTooltip(Tooltip.create(Component.literal(hasClip
                ? "Saves what you last copied or cut, as it was copied, as a new item named from the box below."
                : "Copy or Cut in Select first.")));
        rename.active = it != null && !name.getValue().isBlank() && !name.getValue().trim().equals(it.name());
        place.active = idle && it != null && hasSel;
        place.setTooltip(it != null && !hasSel ? Tooltip.create(Component.literal(
                "Select where it goes first: left-click a block (its lower front right corner).")) : null);
        delete.active = it != null;
        delete.setMessage(Component.literal(confirmDelete ? "Really?" : "Delete")
                .withStyle(confirmDelete ? ChatFormatting.RED : ChatFormatting.RESET));
        exportAll.active = !list.children().isEmpty();
        status.setMessage(Component.literal(ClientBuild.busy ? "Working…" : ClientBuild.status)
                .withStyle(ClientBuild.busy ? ChatFormatting.GRAY : ClientBuild.statusOk ? ChatFormatting.GREEN : ChatFormatting.RED));
    }

    void tick() {
        rename.active = selected() != null && !name.getValue().isBlank() && !name.getValue().trim().equals(selected().name());
    }

    boolean typing() {
        return name.isFocused();
    }

    // ---- the list ----

    final class ItemList extends ObjectSelectionList<ItemList.Entry> {
        ItemList(Minecraft mc, int width, int height, int y) {
            super(mc, width, height, y, ITEM_H);
        }

        void set(List<LibraryStore.Item> items) {
            replaceEntries(items.stream().map(Entry::new).toList());
        }

        void show(Entry e) {
            ensureVisible(e);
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
            ClientBuild.libSelected = e == null ? null : e.item.id();
            ClientBuild.libSelectedSize = e == null ? null : new int[] {e.item.sx(), e.item.sy(), e.item.sz()};
            if (changed) {
                confirmDelete = false;
                if (e != null) name.setValue(e.item.name());
                refresh();
            }
        }

        final class Entry extends ObjectSelectionList.Entry<Entry> {
            final LibraryStore.Item item;

            Entry(LibraryStore.Item item) {
                this.item = item;
            }

            @Override
            public Component getNarration() {
                return Component.literal(item.name());
            }

            @Override
            public void render(GuiGraphics g, int index, int top, int left, int width, int height, int mx, int my, boolean hover, float pt) {
                String n = font.plainSubstrByWidth(item.name(), width - 8);
                g.drawString(font, n, left + 2, top + 2, 0xFFFFFFFF);
                String info = item.sx() + " × " + item.sy() + " × " + item.sz() + " · " + item.count() + " blocks";
                g.drawString(font, info, left + 2, top + 12, 0xFF909090);
                if (item.plan()) {
                    int iw = font.width(info);
                    g.drawString(font, " · AI", left + 2 + iw, top + 12, 0xFF55FFFF);
                }
            }

            @Override
            public boolean mouseClicked(double mx, double my, int button) {
                return true; // the list selects it
            }
        }
    }
}
