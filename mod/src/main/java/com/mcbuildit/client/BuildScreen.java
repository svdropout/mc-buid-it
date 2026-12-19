package com.mcbuildit.client;

import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.MultiLineTextWidget;
import net.minecraft.client.gui.components.tabs.GridLayoutTab;
import net.minecraft.client.gui.components.tabs.TabManager;
import net.minecraft.client.gui.components.tabs.TabNavigationBar;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/**
 * The Build mode side panel (B): Places, Blocks, Build and Library tabs on the left, the world
 * still visible on the right. The game keeps running while it's open.
 */
public final class BuildScreen extends Screen {
    private static int lastTab = 2; // Build
    private final TabManager tabs = new TabManager(this::addRenderableWidget, this::removeWidget);
    private TabNavigationBar bar;
    private final java.util.List<GridLayoutTab> tabList = new java.util.ArrayList<>();
    private int panelW;

    public BuildScreen() {
        super(Component.translatable("mcbuildit.screen.title"));
    }

    @Override
    protected void init() {
        panelW = Math.max(200, Math.min(300, width / 3));
        tabList.clear();
        bar = TabNavigationBar.builder(tabs, panelW)
                .addTabs(placeholder("places"), placeholder("blocks"), placeholder("build"), placeholder("library"))
                .build();
        addRenderableWidget(bar);
        bar.selectTab(lastTab, false);
        repositionElements();
    }

    private GridLayoutTab placeholder(String key) {
        GridLayoutTab tab = new PlaceholderTab(Component.translatable("mcbuildit.tab." + key),
                new MultiLineTextWidget(Component.translatable("mcbuildit.tab.soon"), font).setMaxWidth(panelW - 20));
        tabList.add(tab);
        return tab;
    }

    /** A tab that shows one line of text (until the real tab replaces it). */
    private static final class PlaceholderTab extends GridLayoutTab {
        PlaceholderTab(Component title, MultiLineTextWidget text) {
            super(title);
            layout.rowSpacing(8).createRowHelper(1).addChild(text);
        }
    }

    @Override
    public void repositionElements() {
        if (bar == null) return;
        bar.setWidth(panelW);
        bar.arrangeElements();
        int top = bar.getRectangle().bottom();
        tabs.setTabArea(new ScreenRectangle(0, top, panelW, height - top));
    }

    /** Only the panel gets a background: the world stays visible (and un-blurred) beside it. */
    @Override
    public void renderBackground(GuiGraphics g, int mx, int my, float pt) {
        g.fill(0, 0, panelW, height, 0xC0101010);
    }

    @Override
    public boolean keyPressed(int key, int scan, int mods) {
        if (McBuildItClient.OPEN.matches(key, scan)) {
            onClose();
            return true;
        }
        return super.keyPressed(key, scan, mods);
    }

    @Override
    public void removed() {
        int i = tabList.indexOf(tabs.getCurrentTab());
        if (i >= 0) lastTab = i;
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
