package com.mcbuildit.test;

import com.mcbuildit.ClientState;
import com.mcbuildit.McBuildIt;
import com.mcbuildit.client.BuildInput;
import com.mcbuildit.client.BuildScreen;
import com.mcbuildit.client.ClientBuild;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.core.BlockPos;
import net.minecraft.nbt.CompoundTag;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.neoforge.client.event.ClientTickEvent;

/**
 * Dev-only scripted run (not in the mod jar): with -Dmcbuildit.selftest=true the dev client
 * enters Build mode, uses the panel and saves screenshots to run/screenshots.
 */
@EventBusSubscriber(modid = McBuildIt.MOD_ID, value = Dist.CLIENT)
public final class ClientSelfTest {
    private static int t = -1;

    @SubscribeEvent
    static void tick(ClientTickEvent.Post e) {
        if (!Boolean.getBoolean("mcbuildit.selftest")) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null || mc.level == null) return;
        t++;
        switch (t) {
            case 60 -> mc.player.connection.sendCommand("gamemode build");
            case 80 -> McBuildIt.LOG.info("SELFTEST buildMode={}", ClientState.buildMode());
            case 90 -> {
                var hit = BuildInput.crosshairHit(mc);
                BlockPos below = hit != null ? hit.getBlockPos() : mc.player.blockPosition().below(2);
                ClientBuild.placeOn(below);
                McBuildIt.LOG.info("SELFTEST selection={}", ClientBuild.selection);
            }
            case 100 -> shot(mc, "1-world-selection");
            case 110 -> mc.setScreen(new BuildScreen());
            case 130 -> shot(mc, "2-panel-select");
            case 140 -> ClientBuild.send("copy");
            case 170 -> { shot(mc, "3-after-copy"); McBuildIt.LOG.info("SELFTEST status={} clip={}", ClientBuild.status, ClientBuild.clipSize != null); }
            case 180 -> { ClientBuild.section = ClientBuild.Section.TRANSFORM; ClientBuild.moveX = 12; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 200 -> shot(mc, "4-panel-transform");
            case 210 -> { ClientBuild.section = ClientBuild.Section.FILL; ClientBuild.fillKind = ClientBuild.FillKind.CLIPBOARD; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 230 -> shot(mc, "5-panel-fill-clipboard");
            case 240 -> { ClientBuild.fillKind = ClientBuild.FillKind.BLOCK; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 260 -> shot(mc, "6-panel-fill-block");
            case 270 -> { CompoundTag a = new CompoundTag(); a.putString("block", "glass"); a.putInt("mode", 1); ClientBuild.send("fill_block", a); }
            case 310 -> { shot(mc, "7-after-fill"); McBuildIt.LOG.info("SELFTEST status={} undo={}", ClientBuild.status, ClientBuild.undoLabel); }
            case 320 -> ClientBuild.send("undo");
            case 350 -> { McBuildIt.LOG.info("SELFTEST status={}", ClientBuild.status); mc.setScreen(null); }
            case 370 -> shot(mc, "8-panel-closed");
            case 380 -> { McBuildIt.LOG.info("SELFTEST done"); mc.stop(); }
            default -> {}
        }
    }

    private static void shot(Minecraft mc, String name) {
        Screenshot.grab(mc.gameDirectory, name + ".png", mc.getMainRenderTarget(), m -> {});
    }

    private ClientSelfTest() {}
}
