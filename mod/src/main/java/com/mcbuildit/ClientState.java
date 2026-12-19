package com.mcbuildit;

/** What the client knows about the local player's Build mode. Plain Java so the server can load it. */
public final class ClientState {
    private static volatile boolean buildMode;

    public static boolean buildMode() {
        return buildMode;
    }

    public static void setBuildMode(boolean on) {
        buildMode = on;
    }

    private ClientState() {}
}
