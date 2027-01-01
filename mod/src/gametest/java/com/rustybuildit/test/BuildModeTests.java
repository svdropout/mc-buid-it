package com.rustybuildit.test;

import com.rustybuildit.BuildMode;
import com.rustybuildit.RustyBuildIt;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.GameType;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false) // templates are data/rustybuildit/structure/<name>.nbt
public final class BuildModeTests {

    private static void run(GameTestHelper h, ServerPlayer p, String cmd) {
        h.getLevel().getServer().getCommands().performPrefixedCommand(p.createCommandSourceStack().withPermission(4), cmd);
    }

    private static void check(GameTestHelper h, ServerPlayer p, GameType mode, boolean build, String step) {
        if (p.gameMode.getGameModeForPlayer() != mode || BuildMode.isActive(p) != build) {
            h.fail(step + ": expected " + mode + " build=" + build + ", got " + p.gameMode.getGameModeForPlayer() + " build=" + BuildMode.isActive(p));
        }
    }

    @GameTest(template = "empty")
    public static void gamemodeBuild(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        p.setGameMode(GameType.SURVIVAL);
        run(h, p, "gamemode build");
        check(h, p, GameType.SPECTATOR, true, "/gamemode build");
        run(h, p, "gamemode creative");
        check(h, p, GameType.CREATIVE, false, "/gamemode creative");
        run(h, p, "gamemode build");
        run(h, p, "gamemode spectator");
        check(h, p, GameType.SPECTATOR, false, "/gamemode spectator from build");
        run(h, p, "gamemode build @s");
        check(h, p, GameType.SPECTATOR, true, "/gamemode build @s");
        run(h, p, "gamemode survival");
        check(h, p, GameType.SURVIVAL, false, "/gamemode survival");
        h.succeed();
    }
}
