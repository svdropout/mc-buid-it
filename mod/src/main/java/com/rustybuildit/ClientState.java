package com.rustybuildit;

/** What the client knows about the local player's Build mode. Plain Java so the server can load it. */
public final class ClientState {
    private static volatile boolean buildMode;

    public static boolean buildMode() {
        return buildMode;
    }

    public static void setBuildMode(boolean on) {
        buildMode = on;
    }

    /** Set by the client mod: receives edit results (kept here so the server never loads client classes). */
    public static volatile java.util.function.Consumer<Network.EditResult> editResults = r -> {};

    public static void onEditResult(Network.EditResult r) {
        editResults.accept(r);
    }

    private ClientState() {}
}
