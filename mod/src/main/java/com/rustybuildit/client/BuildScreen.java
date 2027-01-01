package com.rustybuildit.client;

import net.minecraft.client.KeyMapping;
import net.minecraft.client.Options;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.util.FormattedCharSequence;
import net.minecraft.util.Mth;
import org.lwjgl.glfw.GLFW;
import net.minecraft.client.gui.components.MultiLineTextWidget;
import net.minecraft.client.gui.components.tabs.TabManager;
import net.minecraft.client.gui.components.tabs.TabNavigationBar;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/**
 * The Build mode side panel (Ctrl/Cmd+B): Places, Blocks, Build and Library tabs on the left, the world
 * still visible on the right. The game keeps running while it's open, and you can still fly:
 * the movement keys (WASD, Space, Shift, Ctrl) work unless you're typing in a field, right-drag
 * over the world to look around, and scroll over the world to change fly speed. Ctrl/Cmd+B or Esc closes
 * the panel and gives the mouse back to normal looking.
 */
public final class BuildScreen extends Screen {
    private static int lastTab = 2; // Build
    private final TabManager tabs = new TabManager(this::addRenderableWidget, this::removeWidget) {
        @Override
        public void setCurrentTab(net.minecraft.client.gui.components.tabs.Tab tab, boolean sound) {
            ClientBuild.libraryOpen = tab instanceof LibraryTab; // before layout: the hint differs
            super.setCurrentTab(tab, sound);
            int i = tabList.indexOf(tab);
            if (i >= 0) lastTab = i;
        }
    };
    private BuildTab buildTab;
    private LibraryTab libraryTab;
    private PlacesTab placesTab;
    private BlocksTab blocksTab;
    private TabNavigationBar bar;
    private final java.util.List<net.minecraft.client.gui.components.tabs.Tab> tabList = new java.util.ArrayList<>();
    private int panelW;

    public BuildScreen() {
        super(Component.translatable("rustybuildit.screen.title"));
    }

    @Override
    protected void init() {
        takeOverMovement();
        panelW = Math.max(210, Math.min(300, width / 3));
        tabList.clear();
        placesTab = new PlacesTab(this, font, panelW);
        blocksTab = new BlocksTab(this, font, panelW);
        buildTab = new BuildTab(this, font, panelW);
        libraryTab = new LibraryTab(this, font, panelW);
        tabList.addAll(java.util.List.of(placesTab, blocksTab, buildTab, libraryTab));
        bar = TabNavigationBar.builder(tabs, panelW).addTabs(placesTab, blocksTab, buildTab, libraryTab).build();
        ClientBuild.onPlacesChanged = () -> { if (placesTab != null) placesTab.setPlaces(ClientBuild.places); };
        ClientBuild.onChange = () -> {
            if (buildTab != null) buildTab.refresh();
            if (libraryTab != null) libraryTab.refresh();
            if (placesTab != null) placesTab.refresh();
            if (blocksTab != null) blocksTab.refresh();
        };
        ClientBuild.onLibraryChanged = () -> { if (libraryTab != null) libraryTab.reload(); };
        // Minecraft draws the line after the last tab as wide as the whole bar, so it would run on
        // over the world: clip the bar to the panel.
        TabNavigationBar drawn = bar;
        addWidget(bar);
        addRenderableOnly((g, mx, my, pt) -> {
            g.enableScissor(0, 0, panelW, height);
            drawn.render(g, mx, my, pt);
            g.disableScissor();
        });
        bar.selectTab(lastTab, false);
        repositionElements();
    }


    @Override
    public void repositionElements() {
        if (bar == null) return;
        bar.setWidth(panelW);
        bar.arrangeElements();
        int top = bar.getRectangle().bottom();
        tabs.setTabArea(new ScreenRectangle(0, top, panelW, height - top));
        if (tabs.getCurrentTab() != null) tabs.getCurrentTab().doLayout(new ScreenRectangle(0, top, panelW, height - top));
    }

    /** Only the panel gets a background: the world stays visible (and un-blurred) beside it. */
    @Override
    public void renderBackground(GuiGraphics g, int mx, int my, float pt) {
        g.fill(0, 0, panelW, height, 0xC0101010);
    }

    @Override
    public boolean keyPressed(int key, int scan, int mods) {
        // A block type-ahead takes Up / Down / Enter / Tab / Esc while it's showing.
        BlockTypeahead ta = typeahead();
        if (ta != null && ta.key(key)) return true;
        // Enter or Esc in a field gives the keys back to flying (Esc doesn't close the panel then).
        if (typing() && (key == GLFW.GLFW_KEY_ENTER || key == GLFW.GLFW_KEY_KP_ENTER || key == GLFW.GLFW_KEY_ESCAPE)) {
            setFocused(null);
            return true;
        }
        if (!typing() && RustyBuildItClient.isOpenKey(key, scan)) {
            onClose();
            return true;
        }
        if (!typing() && Shortcuts.panelKey(key, scan)) return true;
        // Movement keys fly you around (see BuildInput); don't let Space press a focused button.
        if (!typing() && isMovementKey(key, scan)) return true;
        if (!typing() && RustyBuildItClient.resizeKey(key, scan)) return true;
        return super.keyPressed(key, scan, mods);
    }

    boolean typing() {
        return getFocused() instanceof EditBox box && box.isFocused();
    }

    private boolean isMovementKey(int key, int scan) {
        Options o = minecraft.options;
        for (KeyMapping k : new KeyMapping[] {o.keyUp, o.keyDown, o.keyLeft, o.keyRight, o.keyJump, o.keyShift, o.keySprint}) {
            if (k.matches(key, scan)) return true;
        }
        return false;
    }

    private boolean overWorld(double mx) {
        return mx > panelW;
    }

    /** The left button went down over the world: dragging looks around until it's released. */
    private boolean looking;

    /** The block under the mouse, when it's over the world (for the target outline). */
    net.minecraft.world.phys.BlockHitResult target() {
        var w = minecraft.getWindow();
        double mx = minecraft.mouseHandler.xpos() * w.getGuiScaledWidth() / w.getScreenWidth();
        double my = minecraft.mouseHandler.ypos() * w.getGuiScaledHeight() / w.getScreenHeight();
        return overWorld(mx) ? BuildInput.mouseHit(minecraft, mx, my) : null;
    }

    @Override
    public boolean mouseReleased(double mx, double my, int button) {
        if (button == GLFW.GLFW_MOUSE_BUTTON_LEFT) looking = false;
        return super.mouseReleased(mx, my, button);
    }

    /** Left-drag over the world turns the view, like moving the mouse in-game. */
    @Override
    public boolean mouseDragged(double mx, double my, int button, double dx, double dy) {
        if (button == GLFW.GLFW_MOUSE_BUTTON_LEFT && looking && minecraft.player != null) {
            double scale = minecraft.getWindow().getGuiScale();
            double sens = minecraft.options.sensitivity().get() * 0.6 + 0.2;
            double f = sens * sens * sens * 8.0;
            int invert = minecraft.options.invertYMouse().get() ? -1 : 1;
            minecraft.player.turn(dx * scale * f, dy * scale * f * invert);
            return true;
        }
        return super.mouseDragged(mx, my, button, dx, dy);
    }

    /** Scrolling over the world changes fly speed, as it does in Spectator. */
    @Override
    public boolean mouseScrolled(double mx, double my, double sx, double sy) {
        if (!overWorld(mx) && tabs.getCurrentTab() == buildTab && buildTab.scroll(sy)) return true;
        if (overWorld(mx) && minecraft.player != null && sy != 0) {
            var abilities = minecraft.player.getAbilities();
            abilities.setFlyingSpeed(Mth.clamp(abilities.getFlyingSpeed() + (float) sy * 0.005f, RustyBuildItClient.MIN_FLY_SPEED, 0.2f));
            minecraft.player.displayClientMessage(Component.literal("Fly speed " + Math.round(abilities.getFlyingSpeed() / 0.05f * 100) + "%"), true);
            return true;
        }
        return super.mouseScrolled(mx, my, sx, sy);
    }

    public int panelWidth() {
        return panelW;
    }

    @Override
    public void render(GuiGraphics g, int mx, int my, float pt) {
        super.render(g, mx, my, pt);
        BlockTypeahead ta = typeahead();
        if (ta != null) ta.render(g, mx, my);
        // A thin scroll bar when the Build tab's content doesn't fit.
        if (tabs.getCurrentTab() == buildTab && buildTab.maxScroll > 0) {
            int top = buildTab.contentTop, bottom = buildTab.contentBottom, h = bottom - top;
            int barH = Math.max(12, h * h / buildTab.contentHeight());
            int barY = top + (h - barH) * buildTab.scrollPos() / buildTab.maxScroll;
            g.fill(panelW - 4, top, panelW - 2, bottom, 0x40FFFFFF);
            g.fill(panelW - 4, barY, panelW - 2, barY + barH, 0xC0FFFFFF);
        }
    }

    private net.minecraft.client.player.Input savedInput;

    /** Dropping library .zip files on the window imports them (Library tab). */
    @Override
    public void onFilesDrop(java.util.List<java.nio.file.Path> paths) {
        // Pictures dropped while Fill → AI is showing are reference images for Opus; anything
        // else (library .zip backups, .nbt structures) goes to the Library.
        boolean aiOpen = !ClientBuild.libraryOpen && ClientBuild.section == ClientBuild.Section.FILL
                && ClientBuild.fillKind == ClientBuild.FillKind.AI;
        if (aiOpen && paths.stream().noneMatch(LibraryTab::canImport)) {
            AiFill.addImages(paths);
            rebuild();
            return;
        }
        bar.selectTab(tabList.indexOf(libraryTab), false);
        libraryTab.importFiles(paths);
    }

    @Override
    public void tick() {
        // A new player object (after changing dimension) starts with normal input again.
        takeOverMovement();
        if (libraryTab != null) libraryTab.tick();
        if (buildTab != null) buildTab.tick();
        var current = tabs.getCurrentTab();
        if (current == placesTab) placesTab.tick();
        if (current == blocksTab) blocksTab.tick();
    }

    /** For the dev self-test. */
    public void showBuildForTest() {
        bar.selectTab(tabList.indexOf(buildTab), false);
    }

    /** The block type-ahead on the current tab (Blocks search, or Build → Fill → Block), if any. */
    private BlockTypeahead typeahead() {
        if (tabs.getCurrentTab() == blocksTab) return blocksTab.typeahead();
        if (tabs.getCurrentTab() == buildTab) return buildTab.fillTypeahead;
        return null;
    }

    BuildTab buildTab() {
        return buildTab;
    }

    BlocksTab blocksTab() {
        return blocksTab;
    }

    LibraryTab libraryTab() {
        return libraryTab;
    }

    /** For the dev self-test: 0 Places, 1 Blocks, 2 Build, 3 Library. */
    public void showTabForTest(int i) {
        bar.selectTab(i, false);
    }

    /** Switches to the Build tab, rebuilt (e.g. after Blocks → Use for Fill). */
    void showBuildTab() {
        lastTab = tabList.indexOf(buildTab);
        rebuild();
    }

    /** For the dev self-test. */
    public void showLibraryForTest() {
        bar.selectTab(tabList.indexOf(libraryTab), false);
    }

    @Override
    public void removed() {
        ClientBuild.onChange = () -> {};
        ClientBuild.onLibraryChanged = () -> {};
        ClientBuild.onPlacesChanged = () -> {};
        ClientBuild.libraryOpen = false;
        var p = minecraft.player;
        if (p != null && p.input instanceof PanelInput) {
            p.input = savedInput != null ? savedInput : new net.minecraft.client.player.KeyboardInput(minecraft.options);
        }
        savedInput = null;
    }

    /** Swap in PanelInput so the movement keys keep working while the panel is open. */
    private void takeOverMovement() {
        var p = minecraft.player;
        if (p != null && minecraft.screen == this && !(p.input instanceof PanelInput)) {
            savedInput = p.input;
            p.input = new PanelInput();
        }
    }

    /** Rebuilds the panel (after switching section or fill kind). */
    void rebuild() {
        // Only while this panel is showing: rebuilding a closed panel would take over movement again.
        minecraft.execute(() -> {
            if (minecraft.screen == this) rebuildWidgets();
        });
    }

    /** For the dev self-test. */
    public void rebuildForTest() {
        rebuildWidgets();
    }

    /** Space kept free below the tabs' content. (The controls used to be listed here; they're in Help now.) */
    int hintHeight() {
        return 6;
    }

    void openHelp() {
        minecraft.setScreen(new HelpScreen(this));
    }

    /**
     * Over the world beside the panel, right-click puts the selection's corner on the block under the
     * mouse (Alt: in the air). The left button only looks around.
     */
    @Override
    public boolean mouseClicked(double mx, double my, int button) {
        BlockTypeahead ta = typeahead();
        if (ta != null && button == GLFW.GLFW_MOUSE_BUTTON_LEFT && ta.click(mx, my)) return true;
        if (overWorld(mx) && minecraft.player != null
                && (button == GLFW.GLFW_MOUSE_BUTTON_LEFT || button == GLFW.GLFW_MOUSE_BUTTON_RIGHT)) {
            setFocused(null);
            if (button == GLFW.GLFW_MOUSE_BUTTON_LEFT) looking = true;
            else BuildInput.placeCorner(minecraft, BuildInput.mouseDir(minecraft, mx, my));
            return true;
        }
        return super.mouseClicked(mx, my, button);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
