package com.mcbuildit.client;

import com.mcbuildit.edit.Box;
import java.util.ArrayList;
import java.util.List;
import java.util.function.IntConsumer;
import net.minecraft.ChatFormatting;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.Checkbox;
import net.minecraft.client.gui.components.CycleButton;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.components.MultiLineTextWidget;
import net.minecraft.client.gui.components.StringWidget;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.components.tabs.Tab;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Mth;

/** The Build tab: Select / Transform / Fill, with Undo and Redo at the bottom. */
final class BuildTab implements Tab {
    private static final int GAP = 4, ROW = 20;
    private static final String NEED_SELECTION =
            "Select a region first: left-click a block with the crosshair, or click the world beside this panel.";

    private final BuildScreen screen;
    private final Font font;
    private final int w;
    private final List<AbstractWidget> widgets = new ArrayList<>();
    private final List<int[]> rel = new ArrayList<>(); // x, y, fromBottom
    private int y = 4, bottomY;
    private boolean refreshing;
    private final boolean hadSelection;

    private final EditBox[] corner = new EditBox[3], size = new EditBox[3];
    private StringWidget summary, sizeLine;
    private MultiLineTextWidget numpadLine;
    private MultiLineTextWidget statusText, clipText;
    private Button undo, redo, deselect, paste;
    private Button aiBuild, aiRetry, aiCancel;
    private MultiLineTextWidget aiStatus;
    private boolean aiWasBusy = AiFill.busy();
    private final List<AbstractWidget> actions = new ArrayList<>(); // disabled while the server works

    BuildTab(BuildScreen screen, Font font, int panelW) {
        this.screen = screen;
        this.font = font;
        this.w = panelW - 12;
        this.hadSelection = ClientBuild.selection != null;
        build();
        refresh();
    }

    @Override
    public Component getTabTitle() {
        return Component.translatable("mcbuildit.tab.build");
    }

    @Override
    public void visitChildren(java.util.function.Consumer<AbstractWidget> v) {
        widgets.forEach(v);
    }

    private static final int BOTTOM_BLOCK = ROW + 4 + 30; // status text + Undo/Redo
    private static int scroll;
    private ScreenRectangle area;
    int maxScroll, contentTop, contentBottom;

    /**
     * Content scrolls (mouse wheel over the panel) when the window is too short for it; Undo,
     * Redo and the status line stay at the bottom.
     */
    @Override
    public void doLayout(ScreenRectangle area) {
        this.area = area;
        int bottom = area.bottom() - screen.hintHeight();
        contentTop = area.top();
        contentBottom = bottom - BOTTOM_BLOCK;
        maxScroll = Math.max(0, y - (contentBottom - contentTop));
        scroll = Mth.clamp(scroll, 0, maxScroll);
        for (int i = 0; i < widgets.size(); i++) {
            int[] r = rel.get(i);
            AbstractWidget wd = widgets.get(i);
            if (r[2] == 1) {
                wd.setPosition(area.left() + 6 + r[0], bottom - r[1]);
                continue;
            }
            int py = contentTop + r[1] - scroll;
            wd.setPosition(area.left() + 6 + r[0], py);
            wd.visible = py >= contentTop && py + wd.getHeight() <= contentBottom;
        }
    }

    boolean scroll(double amount) {
        if (maxScroll == 0 || area == null) return false;
        scroll = Mth.clamp(scroll - (int) (amount * 12), 0, maxScroll);
        doLayout(area);
        return true;
    }

    int scrollPos() {
        return scroll;
    }

    int contentHeight() {
        return y;
    }

    // ---- building ----

    /** Fill → Block's type-ahead, while that field is showing; null otherwise. */
    BlockTypeahead fillTypeahead;

    private void build() {
        fillTypeahead = null;
        Button[] secs = new Button[3];
        for (ClientBuild.Section s : ClientBuild.Section.values()) {
            Button b = Button.builder(Component.translatable("mcbuildit.build." + s.name().toLowerCase()), x -> {
                ClientBuild.section = s;
                scroll = 0;
                screen.rebuild();
            }).build();
            b.active = ClientBuild.section != s;
            secs[s.ordinal()] = b;
        }
        row(secs);
        y += 4;
        switch (ClientBuild.section) {
            case SELECT -> buildSelect();
            case TRANSFORM -> buildTransform();
            case FILL -> buildFill();
        }
        buildBottom();
    }

    private void buildSelect() {
        xyz("Corner", corner, i -> v -> setCorner(i, v), (i, d) -> nudgeCorner(i, d));
        xyz("Size", size, i -> v -> setSize(i, v), (i, d) -> nudgeSize(i, d));
        summary = new StringWidget(w, 12, Component.empty(), font).alignLeft();
        add(summary, 0, w, 12);
        sizeLine = new StringWidget(w, 12, Component.empty(), font).alignLeft();
        add(sizeLine, 0, w, 12);
        numpadLine = text(McBuildItClient.numpadModeText(), 0xA0A0A0);
        y += 2;
        deselect = Button.builder(Component.literal("Deselect"), b -> ClientBuild.setSelection(null)).build();
        row(deselect);
        y += 6;
        row(action("Copy", b -> ClientBuild.send("copy")),
                action("Cut", b -> ClientBuild.send("cut")),
                action("Clear", b -> ClientBuild.send("clear")));
        y += 6;
        // Paste: what you copied or cut, placed at the selection's corner (the gold box).
        clipText = text("", 0xE0E0E0);
        row(rotate(ClientBuild.pasteTurns, v -> ClientBuild.pasteTurns = v / 90));
        row(toggle("Flip E–W", ClientBuild.pasteFlipX, v -> ClientBuild.pasteFlipX = v),
                toggle("Flip N–S", ClientBuild.pasteFlipZ, v -> ClientBuild.pasteFlipZ = v));
        row(toggle("Don't change empty space", ClientBuild.pasteSkipAir, v -> ClientBuild.pasteSkipAir = v));
        paste = Button.builder(Component.literal("Paste"), b -> {
            CompoundTag t = new CompoundTag();
            t.putInt("turns", ClientBuild.pasteTurns);
            t.putBoolean("flipX", ClientBuild.pasteFlipX);
            t.putBoolean("flipZ", ClientBuild.pasteFlipZ);
            t.putBoolean("skipAir", ClientBuild.pasteSkipAir);
            ClientBuild.send("paste", t);
        }).tooltip(Tooltip.create(Component.literal(
                "Goes with its corner at the selection's corner: the gold box. Move the selection to change where."))).build();
        row(paste);
    }

    private void buildTransform() {
        if (ClientBuild.selection == null) {
            text(NEED_SELECTION, 0xA0A0A0);
            return;
        }
        EditBox[] move = new EditBox[3];
        xyz("Move", move, null, i -> v -> {
            Integer n = parse(v);
            int val = n == null ? 0 : n;
            if (i == 0) ClientBuild.moveX = val; else if (i == 1) ClientBuild.moveY = val; else ClientBuild.moveZ = val;
        });
        move[0].setValue(String.valueOf(ClientBuild.moveX));
        move[1].setValue(String.valueOf(ClientBuild.moveY));
        move[2].setValue(String.valueOf(ClientBuild.moveZ));
        row(rotate(ClientBuild.turns, v -> ClientBuild.turns = v));
        row(toggle("Flip E–W", ClientBuild.flipX, v -> ClientBuild.flipX = v),
                toggle("Flip N–S", ClientBuild.flipZ, v -> ClientBuild.flipZ = v));
        row(toggle("Duplicate", ClientBuild.duplicate, v -> ClientBuild.duplicate = v));
        row(toggle("Don't change empty space", ClientBuild.transformSkipAir, v -> ClientBuild.transformSkipAir = v));
        text("Turns around the selection's center. The blue box shows where the blocks go.", 0xA0A0A0);
        row(action("Apply", b -> {
            CompoundTag t = new CompoundTag();
            t.putInt("dx", ClientBuild.moveX);
            t.putInt("dy", ClientBuild.moveY);
            t.putInt("dz", ClientBuild.moveZ);
            t.putInt("turns", ClientBuild.turns / 90);
            t.putBoolean("flipX", ClientBuild.flipX);
            t.putBoolean("flipZ", ClientBuild.flipZ);
            t.putBoolean("duplicate", ClientBuild.duplicate);
            t.putBoolean("skipAir", ClientBuild.transformSkipAir);
            ClientBuild.send("transform", t);
        }));
    }

    private void buildFill() {
        Button[] kinds = new Button[ClientBuild.FillKind.values().length];
        for (ClientBuild.FillKind k : ClientBuild.FillKind.values()) {
            Button b = Button.builder(Component.translatable("mcbuildit.fill." + k.name().toLowerCase()), x -> {
                ClientBuild.fillKind = k;
                screen.rebuild();
            }).build();
            b.active = ClientBuild.fillKind != k;
            kinds[k.ordinal()] = b;
        }
        row(kinds);
        y += 4;
        if (ClientBuild.selection == null) {
            text(NEED_SELECTION, 0xA0A0A0);
            return;
        }
        switch (ClientBuild.fillKind) {
            case BLOCK -> {
                EditBox block = new EditBox(font, 0, 0, w, ROW, Component.literal("Block"));
                block.setMaxLength(200);
                block.setValue(ClientBuild.fillBlock);
                block.setHint(Component.literal("stone, oak_planks, glass…").withStyle(ChatFormatting.DARK_GRAY));
                // The same type-ahead as the Blocks search; picking puts the block's id in the box.
                fillTypeahead = new BlockTypeahead(block, font, w, java.util.Set::of, b -> 0, b -> {
                    fillTypeahead.setQuietly(BlockTypeahead.shortId(b));
                    ClientBuild.fillBlock = block.getValue();
                });
                block.setResponder(v -> {
                    ClientBuild.fillBlock = v;
                    fillTypeahead.update();
                });
                row(block);
                row(CycleButton.<Integer>builder(v -> Component.literal(v == 0 ? "Everything" : v == 1 ? "Empty space" : "Solid blocks"))
                        .withValues(0, 1, 2).withInitialValue(ClientBuild.fillMode)
                        .create(0, 0, w, ROW, Component.literal("Replace"), (b, v) -> ClientBuild.fillMode = v));
                row(action("Fill", b -> {
                    CompoundTag t = new CompoundTag();
                    t.putString("block", ClientBuild.fillBlock);
                    t.putInt("mode", ClientBuild.fillMode);
                    ClientBuild.send("fill_block", t);
                }));
            }
            case LAND -> {
                text(ClientBuild.landHills
                        ? "Generates rolling hills that join the ground around the selection: grass (or sand, snow…) on top, dirt, then stone."
                        : "Fills the whole selection with ground: grass (or sand, snow…) where it meets open air, dirt, then stone.", 0xA0A0A0);
                row(CycleButton.<com.mcbuildit.edit.Fills.Ground>builder(g -> Component.literal(g.label))
                        .withValues(com.mcbuildit.edit.Fills.Ground.values()).withInitialValue(ClientBuild.landGround)
                        .create(0, 0, w, ROW, Component.literal("Ground"), (b, v) -> ClientBuild.landGround = v));
                row(CycleButton.<Boolean>builder(v -> Component.literal(v ? "Hills" : "Flat")).withValues(true, false)
                        .withInitialValue(ClientBuild.landHills)
                        .create(0, 0, w, ROW, Component.literal("Shape"), (b, v) -> {
                            ClientBuild.landHills = v;
                            screen.rebuild();
                        }));
                row(toggle("Only empty space", ClientBuild.landOnlyEmpty, v -> ClientBuild.landOnlyEmpty = v));
                row(action("Fill", b -> {
                    CompoundTag t = new CompoundTag();
                    t.putString("ground", ClientBuild.landGround.name());
                    t.putString("shape", ClientBuild.landHills ? "hills" : "flat");
                    t.putBoolean("onlyEmpty", ClientBuild.landOnlyEmpty);
                    ClientBuild.send("fill_land", t);
                }));
            }
            case AI -> buildAi();
        }
    }

    private void buildAi() {
        row(Button.builder(Component.literal("Settings…"), b -> Minecraft.getInstance().setScreen(new SettingsScreen(screen))).build());
        if (ApiKeyStore.get() == null) {
            text("No API key yet: add yours in Settings.", 0xFF7070);
        }
        EditBox ask = new EditBox(font, 0, 0, w, ROW, Component.literal("What to build"));
        ask.setMaxLength(com.mcbuildit.ai.DesignRequest.MAX_PROMPT);
        ask.setValue(AiFill.prompt);
        askHint(ask);
        ask.setResponder(v -> AiFill.prompt = v);
        row(ask);
        Checkbox modify = Checkbox.builder(Component.literal("Modify existing blocks"), font).maxWidth(w).selected(AiFill.modify)
                .onValueChange((b, v) -> {
                    AiFill.modify = v;
                    askHint(ask);
                })
                .tooltip(Tooltip.create(Component.literal("On: AI sees the blocks in the selection and changes only what you ask for. "
                        + "Off: AI designs something new there. A detailed build costs more to send."))).build();
        row(modify);
        aiBuild = Button.builder(Component.literal("Build"), b -> AiFill.start(false)).build();
        aiRetry = Button.builder(Component.literal("Retry"), b -> AiFill.start(true))
                .tooltip(Tooltip.create(Component.literal("Undo the last design and ask for a different one"))).build();
        aiCancel = Button.builder(Component.literal("Cancel"), b -> AiFill.cancel()).build();
        row(aiBuild, aiRetry, aiCancel);
        if (AiFill.images.isEmpty()) {
            text("Drop up to 3 images", 0xA0A0A0);
        } else {
            List<String> names = new ArrayList<>();
            for (RefImages.Ref r : AiFill.images) names.add(r.name());
            text("Images: " + String.join(", ", names), 0xE0E0E0);
            row(Button.builder(Component.literal("Remove images"), b -> {
                AiFill.clearImages();
                screen.rebuild();
            }).build());
        }
        aiStatus = text("", 0xE0E0E0);
        // Room for a two-line result below the status.
        y += 18;
    }

    private static void askHint(EditBox ask) {
        ask.setHint(Component.literal(AiFill.modify ? "add a second floor with a balcony…" : "a cozy stone cottage with a garden…")
                .withStyle(ChatFormatting.DARK_GRAY));
    }

    /** Updates the progress line every tick while Opus works; rebuilds when a design finishes. */
    void tick() {
        boolean busy = AiFill.busy();
        if (busy != aiWasBusy) {
            aiWasBusy = busy;
            if (!busy && ClientBuild.section == ClientBuild.Section.FILL && ClientBuild.fillKind == ClientBuild.FillKind.AI) {
                screen.rebuild();
                return;
            }
        }
        if (aiStatus != null && busy) refreshAi();
    }

    private void refreshAi() {
        if (aiStatus == null) return;
        boolean busy = AiFill.busy();
        aiStatus.setMessage(Component.literal(AiFill.progress())
                .withStyle(busy ? ChatFormatting.GRAY : AiFill.statusOk ? ChatFormatting.WHITE : ChatFormatting.RED));
        Box s = ClientBuild.selection;
        aiBuild.active = !busy && !ClientBuild.busy && s != null;
        aiRetry.active = !busy && !ClientBuild.busy && s != null && AiFill.canRetry();
        aiCancel.active = busy;
    }

    private void buildBottom() {
        undo = Button.builder(Component.literal("Undo"), b -> ClientBuild.send("undo")).build();
        redo = Button.builder(Component.literal("Redo"), b -> ClientBuild.send("redo")).build();
        Button help = Button.builder(Component.literal("?"), b -> screen.openHelp())
                .tooltip(Tooltip.create(Component.literal("Help: all the controls"))).build();
        int hw = ROW, bw = (w - hw - GAP * 2) / 2;
        undo.setWidth(bw);
        redo.setWidth(bw);
        help.setWidth(hw);
        addBottom(undo, 0, ROW + 4);
        addBottom(redo, bw + GAP, ROW + 4);
        addBottom(help, w - hw, ROW + 4);
        statusText = new MultiLineTextWidget(Component.empty(), font).setMaxWidth(w);
        addBottom(statusText, 0, BOTTOM_BLOCK - 4);
    }

    // ---- helpers ----

    private void add(AbstractWidget wd, int x, int width, int height) {
        widgets.add(wd);
        rel.add(new int[] {x, y, 0});
        y += height + GAP;
    }

    private void addBottom(AbstractWidget wd, int x, int fromBottom) {
        widgets.add(wd);
        rel.add(new int[] {x, fromBottom, 1});
    }

    private void row(AbstractWidget... ws) {
        int each = (w - GAP * (ws.length - 1)) / ws.length;
        for (int i = 0; i < ws.length; i++) {
            ws[i].setWidth(each);
            widgets.add(ws[i]);
            rel.add(new int[] {i * (each + GAP), y, 0});
        }
        y += ROW + GAP;
    }

    private MultiLineTextWidget text(String s, int color) {
        MultiLineTextWidget t = new MultiLineTextWidget(Component.literal(s), font).setMaxWidth(w).setColor(color);
        widgets.add(t);
        rel.add(new int[] {0, y, 0});
        y += Math.max(t.getHeight(), 9) + GAP;
        return t;
    }

    /** Label and X / Y / Z boxes; with `nudge`, small ▲ ▼ buttons beside each box (Shift: 5). */
    private void xyz(String label, EditBox[] boxes, java.util.function.BiConsumer<Integer, Integer> nudge,
            java.util.function.IntFunction<java.util.function.Consumer<String>> responder) {
        int lw = 40, each = (w - lw - GAP * 2) / 3, aw = nudge == null ? 0 : 11, bw = each - aw;
        StringWidget l = new StringWidget(lw, ROW, Component.literal(label), font).alignLeft();
        widgets.add(l);
        rel.add(new int[] {0, y, 0});
        String[] axes = {"X", "Y", "Z"};
        for (int i = 0; i < 3; i++) {
            EditBox b = new EditBox(font, 0, 0, bw, ROW, Component.literal(label + " " + axes[i]));
            b.setFilter(s -> s.matches("-?\\d{0,6}"));
            b.setHint(Component.literal(axes[i]).withStyle(ChatFormatting.DARK_GRAY));
            b.setResponder(responder.apply(i));
            boxes[i] = b;
            int bx = lw + i * (each + GAP);
            widgets.add(b);
            rel.add(new int[] {bx, y, 0});
            if (nudge != null) {
                int axis = i;
                for (int up = 0; up < 2; up++) {
                    int sign = up == 0 ? 1 : -1;
                    Arrow ar = new Arrow(aw, ROW / 2, up == 0, () -> nudge.accept(axis, sign * (Screen.hasShiftDown() ? 5 : 1)),
                            Component.literal(label + " " + axes[i] + (up == 0 ? " up" : " down")));
                    widgets.add(ar);
                    rel.add(new int[] {bx + bw, y + up * (ROW / 2), 0});
                }
            }
        }
        y += ROW + GAP;
    }

    private void xyz(String label, EditBox[] boxes, java.util.function.IntFunction<java.util.function.Consumer<String>> responder,
            java.util.function.BiConsumer<Integer, Integer> nudge) {
        xyz(label, boxes, nudge, responder);
    }

    /** A small vanilla-looking button with a ▲ or ▼ drawn in pixels. */
    private static final class Arrow extends Button {
        private final boolean up;

        Arrow(int w, int h, boolean up, Runnable press, Component name) {
            super(0, 0, w, h, name, b -> press.run(), DEFAULT_NARRATION);
            this.up = up;
        }

        @Override
        public void renderString(net.minecraft.client.gui.GuiGraphics g, Font font, int color) {
            int cx = getX() + getWidth() / 2, cy = getY() + getHeight() / 2 - 1;
            for (int r = 0; r < 3; r++) {
                int half = up ? r : 2 - r;
                g.fill(cx - half - 1, cy - 1 + r, cx + half, cy + r, color);
            }
        }
    }

    private Button action(String label, Button.OnPress press) {
        Button b = Button.builder(Component.literal(label), press).build();
        actions.add(b);
        return b;
    }

    private static CycleButton<Boolean> toggle(String label, boolean value, java.util.function.Consumer<Boolean> set) {
        return CycleButton.onOffBuilder(value).create(0, 0, 100, ROW, Component.literal(label), (b, v) -> set.accept(v));
    }

    private static CycleButton<Integer> rotate(int turns, IntConsumer set) {
        return CycleButton.<Integer>builder(v -> Component.literal(v + "°")).withValues(0, 90, 180, 270)
                .withInitialValue(Math.floorMod(turns, 4) * 90)
                .create(0, 0, 100, ROW, Component.literal("Rotate"), (b, v) -> set.accept(v));
    }

    private static Integer parse(String v) {
        try {
            return v.isEmpty() || v.equals("-") ? null : Integer.parseInt(v);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    // ---- typing a selection ----

    private Box selectionOrNew() {
        if (ClientBuild.selection != null) return ClientBuild.selection;
        var p = Minecraft.getInstance().player;
        int[] d = ClientBuild.DEFAULT_SIZE;
        return new Box(Mth.floor(p.getX()), Mth.floor(p.getY()), Mth.floor(p.getZ()), d[0], d[1], d[2]);
    }

    // The Corner row is the anchor (the corner you clicked); the Size row grows the box away from it.

    private void nudgeCorner(int axis, int d) {
        Box s = selectionOrNew();
        ClientBuild.setSelection(s.moved(axis == 0 ? d : 0, axis == 1 ? d : 0, axis == 2 ? d : 0));
    }

    private void nudgeSize(int axis, int d) {
        Box s = selectionOrNew();
        int[] z = {s.sx(), s.sy(), s.sz()};
        ClientBuild.setWorldSize(s, axis, z[axis] + d);
    }

    private void setCorner(int axis, String v) {
        Integer n = parse(v);
        if (refreshing || n == null) return;
        Box s = selectionOrNew();
        int[] a = ClientBuild.anchorXyz(s);
        int d = n - a[axis];
        ClientBuild.setSelection(s.moved(axis == 0 ? d : 0, axis == 1 ? d : 0, axis == 2 ? d : 0));
    }

    private void setSize(int axis, String v) {
        Integer n = parse(v);
        if (refreshing || n == null || n < 1) return;
        ClientBuild.setWorldSize(selectionOrNew(), axis, n);
    }

    /** Test only: focuses Fill → Block and types into it. */
    void typeFillForTest(String text) {
        for (var wdg : widgets) {
            if (wdg instanceof EditBox e && e.getMessage().getString().equals("Block")) {
                screen.setFocused(e);
                e.setFocused(true);
                e.setValue(text);
            }
        }
    }

    /** Test only: presses a Size ▲ (+) or ▼ (−) button and returns the Corner fields' text. */
    String[] nudgeSizeForTest(int axis, int d) {
        nudgeSize(axis, d);
        refresh();
        String[] out = new String[3];
        for (int i = 0; i < 3; i++) out[i] = corner[i] == null ? "" : corner[i].getValue();
        return out;
    }

    // ---- refresh from state ----

    void refresh() {
        if ((ClientBuild.selection != null) != hadSelection && ClientBuild.section != ClientBuild.Section.SELECT) {
            screen.rebuild();
            return;
        }
        refreshing = true;
        Box s = ClientBuild.selection;
        int[] c = s == null ? null : ClientBuild.anchorXyz(s);
        int[] z = s == null ? null : new int[] {s.sx(), s.sy(), s.sz()};
        for (int i = 0; i < 3; i++) {
            if (corner[i] != null) setIfIdle(corner[i], c == null ? "" : String.valueOf(c[i]));
            if (size[i] != null) setIfIdle(size[i], z == null ? "" : String.valueOf(z[i]));
        }
        refreshing = false;
        if (summary != null) {
            summary.setMessage(s == null ? Component.literal("Nothing selected").withStyle(ChatFormatting.GRAY)
                    : Component.literal(s.volume() + " blocks"));
        }
        if (sizeLine != null) sizeLine.setMessage(Component.literal(ClientBuild.sizeText()).withStyle(ChatFormatting.GRAY));
        if (deselect != null) deselect.active = s != null;
        if (numpadLine != null) numpadLine.setMessage(Component.literal(McBuildItClient.numpadModeText()));
        if (clipText != null) {
            clipText.setMessage(ClientBuild.clipSize == null
                    ? Component.literal("The clipboard is empty: Copy or Cut first.").withStyle(ChatFormatting.GRAY)
                    : Component.literal("Clipboard: " + ClientBuild.clipSize[0] + " × " + ClientBuild.clipSize[1] + " × "
                            + ClientBuild.clipSize[2] + " · " + ClientBuild.clipCount + " blocks"));
        }
        for (AbstractWidget a : actions) {
            a.active = !ClientBuild.busy && s != null;
        }
        if (paste != null) paste.active = !ClientBuild.busy && s != null && ClientBuild.clipSize != null;
        refreshAi();
        undo.active = !ClientBuild.busy && ClientBuild.undoLabel != null;
        redo.active = !ClientBuild.busy && ClientBuild.redoLabel != null;
        undo.setTooltip(ClientBuild.undoLabel == null ? null : Tooltip.create(Component.literal("Undo " + ClientBuild.undoLabel)));
        redo.setTooltip(ClientBuild.redoLabel == null ? null : Tooltip.create(Component.literal("Redo " + ClientBuild.redoLabel)));
        statusText.setMessage(Component.literal(ClientBuild.busy ? "Working…" : ClientBuild.status)
                .withStyle(ClientBuild.busy ? ChatFormatting.GRAY : ClientBuild.statusOk ? ChatFormatting.GREEN : ChatFormatting.RED));
    }

    private static void setIfIdle(EditBox b, String v) {
        if (!b.isFocused() && !b.getValue().equals(v)) b.setValue(v);
    }
}
