package com.rustybuildit;

import com.mojang.serialization.Codec;
import java.util.function.Supplier;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.GameType;
import net.neoforged.neoforge.attachment.AttachmentType;
import net.neoforged.neoforge.network.PacketDistributor;
import net.neoforged.neoforge.registries.DeferredRegister;
import net.neoforged.neoforge.registries.NeoForgeRegistries;

/**
 * Build mode is Spectator (fly through blocks, no inventory) plus the Rusty Build It tools. Vanilla's
 * game modes are a fixed list, so Build is a flag saved on the player alongside Spectator; any
 * other /gamemode turns it off (see BuildModeEvents).
 */
public final class BuildMode {
    public static final DeferredRegister<AttachmentType<?>> ATTACHMENTS =
            DeferredRegister.create(NeoForgeRegistries.ATTACHMENT_TYPES, RustyBuildIt.MOD_ID);

    public static final Supplier<AttachmentType<Boolean>> ACTIVE = ATTACHMENTS.register("build_mode",
            () -> AttachmentType.builder(() -> false).serialize(Codec.BOOL).copyOnDeath().build());

    public static boolean isActive(Player p) {
        return p.getData(ACTIVE);
    }

    /** Turns Build mode on: the flag first, so the switch to Spectator doesn't clear it. */
    public static void enter(ServerPlayer p) {
        set(p, true);
        p.setGameMode(GameType.SPECTATOR);
    }

    public static void set(ServerPlayer p, boolean on) {
        p.setData(ACTIVE, on);
        sync(p);
    }

    public static void sync(ServerPlayer p) {
        // Only to clients that have the mod (a vanilla client joining a server would reject it).
        if (p.connection != null && p.connection.hasChannel(Network.BuildModePayload.TYPE)) {
            PacketDistributor.sendToPlayer(p, new Network.BuildModePayload(isActive(p)));
        }
    }

    private BuildMode() {}
}
