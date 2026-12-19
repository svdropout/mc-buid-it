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
    public static final ModConfigSpec.BooleanValue SHOW_MAP = B
            .comment("Show the mini map while in Build mode. Turn off if you use another map mod.")
            .define("showMap", true);

    public static final ModConfigSpec SPEC = B.build();

    private ClientConfig() {}
}
