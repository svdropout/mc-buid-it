package com.rustybuildit;

import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.context.ParsedArgument;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import java.util.Collection;
import java.util.List;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.commands.arguments.EntityArgument;
import net.minecraft.commands.arguments.selector.EntitySelector;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.GameType;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.neoforge.event.CommandEvent;
import net.neoforged.neoforge.event.RegisterCommandsEvent;
import net.neoforged.neoforge.event.entity.player.PlayerEvent;

/** /gamemode build, and keeping the Build flag in step with the player's real game mode. */
public final class BuildModeEvents {

    /** Adds "build" next to survival/creative/adventure/spectator in vanilla's /gamemode. */
    @SubscribeEvent
    static void onRegisterCommands(RegisterCommandsEvent e) {
        e.getDispatcher().register(Commands.literal("gamemode")
                .requires(s -> s.hasPermission(2))
                .then(Commands.literal("build")
                        .executes(c -> enter(c, List.of(c.getSource().getPlayerOrException())))
                        .then(Commands.argument("target", EntityArgument.players())
                                .executes(c -> enter(c, EntityArgument.getPlayers(c, "target"))))));
    }

    private static int enter(CommandContext<CommandSourceStack> c, Collection<ServerPlayer> players) {
        CommandSourceStack src = c.getSource();
        for (ServerPlayer p : players) {
            BuildMode.enter(p);
            if (src.getEntity() == p) {
                src.sendSuccess(() -> Component.translatable("commands.rustybuildit.gamemode.self"), true);
            } else {
                p.sendSystemMessage(Component.translatable("commands.rustybuildit.gamemode.changed"));
                src.sendSuccess(() -> Component.translatable("commands.rustybuildit.gamemode.other", p.getDisplayName()), true);
            }
        }
        return players.size();
    }

    /** Any change to another game mode (commands, F3+N, F3+F4) leaves Build mode. */
    @SubscribeEvent
    static void onGameModeChange(PlayerEvent.PlayerChangeGameModeEvent e) {
        if (e.getNewGameMode() != GameType.SPECTATOR && e.getEntity() instanceof ServerPlayer p && BuildMode.isActive(p)) {
            BuildMode.set(p, false);
        }
    }

    /**
     * "/gamemode spectator" while already building doesn't change the game mode (so no event
     * fires), but should still leave Build mode for plain Spectator.
     */
    @SubscribeEvent
    static void onCommand(CommandEvent e) {
        var ctx = e.getParseResults().getContext();
        if (ctx.getNodes().isEmpty() || !"gamemode".equals(ctx.getNodes().get(0).getNode().getName())) return;
        ParsedArgument<CommandSourceStack, ?> mode = ctx.getArguments().get("gamemode");
        if (mode == null || mode.getResult() != GameType.SPECTATOR) return;
        ParsedArgument<CommandSourceStack, ?> target = ctx.getArguments().get("target");
        try {
            Collection<ServerPlayer> players = target != null && target.getResult() instanceof EntitySelector sel
                    ? sel.findPlayers(ctx.getSource())
                    : List.of(ctx.getSource().getPlayerOrException());
            for (ServerPlayer p : players) if (BuildMode.isActive(p)) BuildMode.set(p, false);
        } catch (CommandSyntaxException ignored) {
            // The command itself will report the problem.
        }
    }

    @SubscribeEvent
    static void onLogin(PlayerEvent.PlayerLoggedInEvent e) {
        if (e.getEntity() instanceof ServerPlayer p) BuildMode.sync(p);
    }

    @SubscribeEvent
    static void onRespawn(PlayerEvent.PlayerRespawnEvent e) {
        if (e.getEntity() instanceof ServerPlayer p) BuildMode.sync(p);
    }

    @SubscribeEvent
    static void onLogout(PlayerEvent.PlayerLoggedOutEvent e) {
        if (e.getEntity() instanceof ServerPlayer p) com.rustybuildit.edit.EditService.forget(p);
    }

    private BuildModeEvents() {}
}
