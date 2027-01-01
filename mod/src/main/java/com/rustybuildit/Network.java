package com.rustybuildit;

import com.rustybuildit.edit.EditService;
import io.netty.buffer.ByteBuf;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.network.codec.ByteBufCodecs;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.neoforged.neoforge.network.event.RegisterPayloadHandlersEvent;

public final class Network {

    /** Server → client: whether the player is in Build mode. */
    public record BuildModePayload(boolean on) implements CustomPacketPayload {
        public static final Type<BuildModePayload> TYPE = new Type<>(RustyBuildIt.id("build_mode"));
        public static final StreamCodec<ByteBuf, BuildModePayload> CODEC =
                ByteBufCodecs.BOOL.map(BuildModePayload::new, BuildModePayload::on);

        @Override
        public Type<? extends CustomPacketPayload> type() {
            return TYPE;
        }
    }

    /** Client → server: an action from the Build panel ("copy", "fill_block", "undo"…). */
    public record EditRequest(String op, CompoundTag args) implements CustomPacketPayload {
        public static final Type<EditRequest> TYPE = new Type<>(RustyBuildIt.id("edit"));
        public static final StreamCodec<ByteBuf, EditRequest> CODEC = StreamCodec.composite(
                ByteBufCodecs.STRING_UTF8, EditRequest::op, ByteBufCodecs.COMPOUND_TAG, EditRequest::args, EditRequest::new);

        @Override
        public Type<? extends CustomPacketPayload> type() {
            return TYPE;
        }
    }

    /** Server → client: what happened, plus clipboard / undo / selection info. */
    public record EditResult(boolean ok, String message, CompoundTag info) implements CustomPacketPayload {
        public static final Type<EditResult> TYPE = new Type<>(RustyBuildIt.id("edit_result"));
        public static final StreamCodec<ByteBuf, EditResult> CODEC = StreamCodec.composite(
                ByteBufCodecs.BOOL, EditResult::ok, ByteBufCodecs.STRING_UTF8, EditResult::message,
                ByteBufCodecs.COMPOUND_TAG, EditResult::info, EditResult::new);

        @Override
        public Type<? extends CustomPacketPayload> type() {
            return TYPE;
        }
    }

    static void register(RegisterPayloadHandlersEvent e) {
        var r = e.registrar("1");
        r.playToClient(BuildModePayload.TYPE, BuildModePayload.CODEC,
                (payload, ctx) -> ClientState.setBuildMode(payload.on()));
        r.playToClient(EditResult.TYPE, EditResult.CODEC, (payload, ctx) -> ClientState.onEditResult(payload));
        r.playToServer(EditRequest.TYPE, EditRequest.CODEC, (payload, ctx) -> {
            if (ctx.player() instanceof ServerPlayer p) EditService.handle(p, payload.op(), payload.args());
        });
    }

    private Network() {}
}
