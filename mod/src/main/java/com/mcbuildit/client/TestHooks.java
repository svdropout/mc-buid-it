package com.mcbuildit.client;

/** Package-private bits the dev self-test needs. */
public final class TestHooks {
    public static void requestPlaces() {
        PlacesTab.request();
    }

    public static int outlinesFound() {
        return BlockOutlines.found;
    }

    private static BuildScreen screen() {
        return net.minecraft.client.Minecraft.getInstance().screen instanceof BuildScreen b ? b : null;
    }

    /** Types into the Blocks tab search; returns the type-ahead's suggestions (block ids). */
    public static java.util.List<String> blockSuggestions(String text) {
        BlocksTab t = screen().blocksTab();
        t.typeForTest(text);
        return t.suggestionsForTest().stream().map(BlocksTab::id).toList();
    }

    /** Picks the highlighted suggestion (as Enter does); returns the ids the list shows after. */
    public static java.util.List<String> pickSuggestion() {
        BlocksTab t = screen().blocksTab();
        t.suggestKey(org.lwjgl.glfw.GLFW.GLFW_KEY_ENTER);
        return t.shownForTest().stream().map(BlocksTab::id).toList();
    }

    public static String selectedBlock() {
        return BlocksTab.selectedBlock == null ? null : BlocksTab.id(BlocksTab.selectedBlock);
    }

    /** Library: type a name and press Save Selection / Save Clipboard; true if it asked for a name instead. */
    public static boolean librarySave(String name, boolean clipboard) {
        LibraryTab t = screen().libraryTab();
        t.saveForTest(name, clipboard);
        return t.needsNameForTest();
    }

    public static boolean flyToSelection() {
        return ClientBuild.flyToSelection();
    }

    private TestHooks() {}
}
