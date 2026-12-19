package com.mcbuildit;

import io.netty.buffer.ByteBuf;
import net.minecraft.network.codec.ByteBufCodecs;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.neoforged.neoforge.network.event.RegisterPayloadHandlersEvent;

public final class Network {

    /** Server → client: whether the player is in Build mode. */
    public record BuildModePayload(boolean on) implements CustomPacketPayload {
        public static final Type<BuildModePayload> TYPE = new Type<>(McBuildIt.id("build_mode"));
        public static final StreamCodec<ByteBuf, BuildModePayload> CODEC =
                ByteBufCodecs.BOOL.map(BuildModePayload::new, BuildModePayload::on);

        @Override
        public Type<? extends CustomPacketPayload> type() {
            return TYPE;
        }
    }

    static void register(RegisterPayloadHandlersEvent e) {
        e.registrar("1").playToClient(BuildModePayload.TYPE, BuildModePayload.CODEC,
                (payload, ctx) -> ClientState.setBuildMode(payload.on()));
    }

    private Network() {}
}
