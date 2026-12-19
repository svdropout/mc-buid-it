package com.mcbuildit.client;

/** Package-private bits the dev self-test needs. */
public final class TestHooks {
    public static void requestPlaces() {
        PlacesTab.request();
    }

    public static int outlinesFound() {
        return BlockOutlines.found;
    }

    private TestHooks() {}
}
