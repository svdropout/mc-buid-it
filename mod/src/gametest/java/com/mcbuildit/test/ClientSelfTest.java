package com.mcbuildit.test;

import com.mcbuildit.ClientState;
import com.mcbuildit.McBuildIt;
import com.mcbuildit.client.BuildInput;
import com.mcbuildit.client.BuildScreen;
import com.mcbuildit.client.ClientBuild;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import com.mcbuildit.client.PanelInput;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.Vec3;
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
            case 85 -> checkCornerMath();
            case 90 -> {
                var hit = new BlockHitResult(Vec3.atCenterOf(mc.player.blockPosition().below(2)), Direction.UP,
                        mc.player.blockPosition().below(2), false);
                ClientBuild.placeAt(hit, mc.player.getDirection());
                BlockPos want = hit.getBlockPos().above();
                BlockPos got = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                McBuildIt.LOG.info("SELFTEST place facing={} corner {} (want {}) selection={} {}", ClientBuild.facing, got, want,
                        ClientBuild.selection, got.equals(want) ? "OK" : "WRONG");
                ClientBuild.resize(0, 3);
                ClientBuild.resize(2, -2);
                ClientBuild.resize(1, 5);
                BlockPos after = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                McBuildIt.LOG.info("SELFTEST resize -> {} corner {} {}", ClientBuild.sizeText(), after,
                        after.equals(want) && ClientBuild.sizeText().equals("Selection 12 wide × 12 high × 7 deep") ? "OK" : "WRONG");
            }
            case 100 -> shot(mc, "1-world-selection");
            case 110 -> mc.setScreen(new BuildScreen());
            case 112 -> {
                start = mc.player.position();
                PanelInput.keyDown = k -> k == mc.options.keyUp; // hold W
            }
            case 125 -> {
                PanelInput.keyDown = k -> BuildInput.down(mc, k);
                McBuildIt.LOG.info("SELFTEST moved {} blocks with the panel open (input={}) {}",
                        String.format("%.2f", mc.player.position().distanceTo(start)), mc.player.input.getClass().getSimpleName(),
                        mc.player.position().distanceTo(start) > 1 ? "OK" : "WRONG");
            }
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
            case 370 -> {
                shot(mc, "8-panel-closed");
                McBuildIt.LOG.info("SELFTEST input after closing={} {}", mc.player.input.getClass().getSimpleName(),
                        mc.player.input instanceof PanelInput ? "WRONG" : "OK");
            }
            case 380 -> { mc.setScreen(new BuildScreen()); }
            case 385 -> ((BuildScreen) mc.screen).showLibraryForTest();
            case 390 -> { CompoundTag n = new CompoundTag(); n.putString("name", "Selftest hut"); ClientBuild.send("lib_save", n); }
            case 430 -> {
                shot(mc, "9-library-saved");
                McBuildIt.LOG.info("SELFTEST library status={} items={} selected={} {}", ClientBuild.status,
                        com.mcbuildit.library.LibraryStore.get().list().size(), ClientBuild.libSelected,
                        ClientBuild.statusOk && ClientBuild.libSelected != null ? "OK" : "WRONG");
            }
            case 440 -> {
                CompoundTag a = new CompoundTag();
                a.putString("id", ClientBuild.libSelected);
                a.putInt("turns", 1);
                a.putBoolean("skipAir", true);
                ClientBuild.libTurns = 1;
                ClientBuild.send("lib_place", a);
            }
            case 480 -> {
                shot(mc, "10-library-placed");
                McBuildIt.LOG.info("SELFTEST place status={} {}", ClientBuild.status, ClientBuild.statusOk ? "OK" : "WRONG");
            }
            case 490 -> { McBuildIt.LOG.info("SELFTEST done"); mc.stop(); }
            default -> {}
        }
    }

    private static Vec3 start;

    /** For each facing, the clicked corner must come back as the box's lower front right corner. */
    private static void checkCornerMath() {
        BlockPos a = new BlockPos(10, 64, -5);
        for (Direction f : Direction.Plane.HORIZONTAL) {
            var box = ClientBuild.boxFromForTest(a, f, 4, 3, 6);
            BlockPos back = ClientBuild.anchorOf(box, f);
            // Width runs to the player's left, depth away from them.
            BlockPos farLeft = a.relative(f.getCounterClockWise(), 3).relative(f, 5);
            boolean inside = box.aabb().contains(Vec3.atCenterOf(farLeft));
            McBuildIt.LOG.info("SELFTEST corner math facing={} box={} {}", f, box, back.equals(a) && inside ? "OK" : "WRONG");
        }
    }

    private static void shot(Minecraft mc, String name) {
        Screenshot.grab(mc.gameDirectory, name + ".png", mc.getMainRenderTarget(), m -> {});
    }

    private ClientSelfTest() {}
}
