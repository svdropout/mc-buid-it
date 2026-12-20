package com.mcbuildit;

import net.neoforged.neoforge.common.ModConfigSpec;

/**
 * Client settings, saved in config/mcbuildit-client.toml. The Anthropic key is NOT stored here
 * (config folders get shared in modpacks); see client.ApiKeyStore.
 */
public final class ClientConfig {
    private static final ModConfigSpec.Builder B = new ModConfigSpec.Builder();

    public static final ModConfigSpec.BooleanValue SHOW_INFO = B
            .comment("Show the Info panel (position, facing, speed) while in Build mode.")
            .define("showInfo", true);
    /** Set once the Build panel key has been moved from plain B to Ctrl/Cmd+B (version 0.2). */
    public static final ModConfigSpec.BooleanValue OPEN_KEY_MOVED = B
            .comment("Internal: the Build panel key was moved from B to Ctrl/Cmd+B once. Leave as is.")
            .define("openKeyMoved", false);

    public static final ModConfigSpec SPEC = B.build();

    private ClientConfig() {}
}
