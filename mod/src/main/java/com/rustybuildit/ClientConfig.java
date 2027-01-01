package com.rustybuildit;

import com.rustybuildit.ai.OpusDesigner;
import net.neoforged.neoforge.common.ModConfigSpec;

/**
 * Client settings, saved in config/rustybuildit-client.toml. The Anthropic key is NOT stored here
 * (config folders get shared in modpacks); see client.ApiKeyStore.
 */
public final class ClientConfig {
    private static final ModConfigSpec.Builder B = new ModConfigSpec.Builder();

    public static final ModConfigSpec.BooleanValue SHOW_INFO = B
            .comment("Show the Info panel (position, facing, speed) while in Build mode.")
            .define("showInfo", true);
    public static final ModConfigSpec.EnumValue<OpusDesigner.Effort> AI_EFFORT = B
            .comment("How much AI thinks before it writes a design. HIGH takes longer and costs more.")
            .defineEnum("aiThinking", OpusDesigner.Effort.MEDIUM);
    public static final ModConfigSpec.ConfigValue<Integer> AI_MAX_TOKENS = B
            .comment("Most tokens one AI design may use, thinking included. A design that reaches it fails, and is still billed.")
            // Not defineInList: it crashes on a settings file from before this setting (List.of refuses null).
            .define("aiTokenLimit", OpusDesigner.MAX_TOKENS, v -> v instanceof Integer n && OpusDesigner.TOKEN_LIMITS.contains(n));
    /** Set once the Build panel key has been moved from plain B to Ctrl/Cmd+B (version 0.2). */
    public static final ModConfigSpec.BooleanValue OPEN_KEY_MOVED = B
            .comment("Internal: the Build panel key was moved from B to Ctrl/Cmd+B once. Leave as is.")
            .define("openKeyMoved", false);

    public static final ModConfigSpec SPEC = B.build();

    private ClientConfig() {}
}
