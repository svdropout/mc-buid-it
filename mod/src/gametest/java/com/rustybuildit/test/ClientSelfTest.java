package com.rustybuildit.test;

import com.rustybuildit.ClientState;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.client.BuildInput;
import com.rustybuildit.client.BuildScreen;
import com.rustybuildit.client.ClientBuild;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import com.rustybuildit.client.PanelInput;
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
 * Dev-only scripted run (not in the mod jar): with -Drustybuildit.selftest=true the dev client
 * enters Build mode, uses the panel and saves screenshots to run/screenshots.
 */
@EventBusSubscriber(modid = RustyBuildIt.MOD_ID, value = Dist.CLIENT)
public final class ClientSelfTest {
    private static int t = -1;

    @SubscribeEvent
    static void tick(ClientTickEvent.Post e) {
        if (!Boolean.getBoolean("rustybuildit.selftest")) return;
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null || mc.level == null) return;
        t++;
        switch (t) {
            case 60 -> mc.player.connection.sendCommand("gamemode build");
            case 80 -> {
                RustyBuildIt.LOG.info("SELFTEST buildMode={}", ClientState.buildMode());
                var k = com.rustybuildit.client.RustyBuildItClient.OPEN;
                RustyBuildIt.LOG.info("SELFTEST open key={} modifier={} moved={} {}", k.getTranslatedKeyMessage().getString(), k.getKeyModifier(),
                        com.rustybuildit.ClientConfig.OPEN_KEY_MOVED.get(),
                        k.getKeyModifier() == net.neoforged.neoforge.client.settings.KeyModifier.CONTROL
                                && k.getKey().getValue() == org.lwjgl.glfw.GLFW.GLFW_KEY_B && com.rustybuildit.ClientConfig.OPEN_KEY_MOVED.get() ? "OK" : "WRONG");
            }
            case 85 -> checkCornerMath();
            case 86 -> mc.setScreen(new com.rustybuildit.client.SettingsScreen(null));
            case 89 -> {
                shot(mc, "0-settings");
                mc.setScreen(null);
            }
            case 90 -> {
                var hit = new BlockHitResult(Vec3.atCenterOf(mc.player.blockPosition().below(2)), Direction.UP,
                        mc.player.blockPosition().below(2), false);
                ClientBuild.placeAt(hit, mc.player.getDirection());
                BlockPos want = hit.getBlockPos().above();
                BlockPos got = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                RustyBuildIt.LOG.info("SELFTEST place facing={} corner {} (want {}) selection={} {}", ClientBuild.facing, got, want,
                        ClientBuild.selection, got.equals(want) ? "OK" : "WRONG");
                ClientBuild.resize(0, 3);
                ClientBuild.resize(2, -2);
                ClientBuild.resize(1, 5);
                BlockPos after = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                RustyBuildIt.LOG.info("SELFTEST resize -> {} corner {} {}", ClientBuild.sizeText(), after,
                        after.equals(want) && ClientBuild.sizeText().equals("Selection 12 wide × 12 high × 7 deep") ? "OK" : "WRONG");
            }
            case 100 -> shot(mc, "1-world-selection");
            case 110 -> mc.setScreen(new BuildScreen());
            case 112 -> {
                start = mc.player.position();
                realKeyDown = PanelInput.keyDown;
                PanelInput.keyDown = k -> k == mc.options.keyUp; // hold W
            }
            case 125 -> {
                PanelInput.keyDown = realKeyDown;
                RustyBuildIt.LOG.info("SELFTEST moved {} blocks with the panel open (input={}) {}",
                        String.format("%.2f", mc.player.position().distanceTo(start)), mc.player.input.getClass().getSimpleName(),
                        mc.player.position().distanceTo(start) > 1 ? "OK" : "WRONG");
            }
            case 128 -> {
                // #16: Size X ▲ in the panel keeps the anchor, and Corner shows the anchor.
                BlockPos before = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                int sx = ClientBuild.selection.sx();
                String[] shown = com.rustybuildit.client.TestHooks.panelNudgeSize(0, 2);
                BlockPos after = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                boolean ok = after.equals(before) && ClientBuild.selection.sx() == sx + 2 && shown != null
                        && shown[0].equals(String.valueOf(after.getX())) && shown[1].equals(String.valueOf(after.getY()))
                        && shown[2].equals(String.valueOf(after.getZ()));
                RustyBuildIt.LOG.info("SELFTEST panel Size X +2 facing={} anchor {} -> {} sx {} -> {} corner fields={} {}", ClientBuild.facing,
                        before, after, sx, ClientBuild.selection.sx(), shown == null ? "none" : String.join(" ", shown), ok ? "OK" : "WRONG");
            }
            case 130 -> shot(mc, "2-panel-select");
            case 140 -> ClientBuild.send("copy");
            case 170 -> { shot(mc, "3-after-copy"); RustyBuildIt.LOG.info("SELFTEST status={} clip={}", ClientBuild.status, ClientBuild.clipSize != null); }
            case 180 -> { ClientBuild.section = ClientBuild.Section.TRANSFORM; ClientBuild.moveX = 12; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 200 -> shot(mc, "4-panel-transform");
            case 210 -> { ClientBuild.section = ClientBuild.Section.SELECT; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 230 -> shot(mc, "5-select-paste");
            case 240 -> { ClientBuild.section = ClientBuild.Section.FILL; ClientBuild.fillKind = ClientBuild.FillKind.BLOCK; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 248 -> RustyBuildIt.LOG.info("SELFTEST fill typeahead 'polished and' -> {}",
                    com.rustybuildit.client.TestHooks.fillSuggestions("polished and"));
            case 252 -> shot(mc, "6a-fill-typeahead");
            case 254 -> {
                String got = com.rustybuildit.client.TestHooks.pickFillSuggestion();
                RustyBuildIt.LOG.info("SELFTEST fill typeahead picked '{}' {}", got, "polished_andesite".equals(got) ? "OK" : "WRONG");
                var again = com.rustybuildit.client.TestHooks.fillSuggestions("stone_br");
                RustyBuildIt.LOG.info("SELFTEST fill typeahead 'stone_br' -> {} {}", again,
                        again != null && !again.isEmpty() && again.get(0).equals("minecraft:stone_bricks") ? "OK" : "WRONG");
                com.rustybuildit.client.TestHooks.pickFillSuggestion();
                var none = com.rustybuildit.client.TestHooks.fillSuggestions("oak_stairs[facing=east]");
                RustyBuildIt.LOG.info("SELFTEST fill typeahead hides for block states -> {} {}", none, none != null && none.isEmpty() ? "OK" : "WRONG");
            }
            case 260 -> shot(mc, "6-panel-fill-block");
            case 270 -> { CompoundTag a = new CompoundTag(); a.putString("block", "glass"); a.putInt("mode", 1); ClientBuild.send("fill_block", a); }
            case 310 -> { shot(mc, "7-after-fill"); RustyBuildIt.LOG.info("SELFTEST status={} undo={}", ClientBuild.status, ClientBuild.undoLabel); }
            case 320 -> ClientBuild.send("undo");
            case 328 -> {
                // Transform: Move X = 1 and Apply twice moves the blocks twice (#18).
                ClientBuild.section = ClientBuild.Section.TRANSFORM;
                ClientBuild.moveX = 1;
                ((BuildScreen) mc.screen).rebuildForTest();
                moveFrom = ClientBuild.selection.x();
                com.rustybuildit.client.TestHooks.press("Apply");
            }
            case 336 -> com.rustybuildit.client.TestHooks.press("Apply");
            case 345 -> {
                int d = ClientBuild.selection.x() - moveFrom;
                RustyBuildIt.LOG.info("SELFTEST Move X=1 applied twice moved {} status={} {}", d, ClientBuild.status,
                        d == 2 && ClientBuild.statusOk && ClientBuild.moveX == 1 ? "OK" : "WRONG");
                ClientBuild.moveX = 0;
            }
            case 350 -> { RustyBuildIt.LOG.info("SELFTEST status={}", ClientBuild.status); mc.setScreen(null); }
            case 370 -> {
                shot(mc, "8-panel-closed");
                RustyBuildIt.LOG.info("SELFTEST input after closing={} {}", mc.player.input.getClass().getSimpleName(),
                        mc.player.input instanceof PanelInput ? "WRONG" : "OK");
            }
            case 380 -> { mc.setScreen(new BuildScreen()); }
            case 385 -> ((BuildScreen) mc.screen).showLibraryForTest();
            case 386 -> {
                boolean asked = com.rustybuildit.client.TestHooks.librarySave("", false);
                RustyBuildIt.LOG.info("SELFTEST library save with no name asks for one={} {}", asked, asked ? "OK" : "WRONG");
            }
            case 388 -> shot(mc, "9a-library-needs-name");
            case 390 -> com.rustybuildit.client.TestHooks.librarySave("Selftest hut", false);
            case 430 -> {
                shot(mc, "9-library-saved");
                RustyBuildIt.LOG.info("SELFTEST library status={} items={} selected={} {}", ClientBuild.status,
                        com.rustybuildit.library.LibraryStore.get().list().size(), ClientBuild.libSelected,
                        ClientBuild.statusOk && ClientBuild.libSelected != null ? "OK" : "WRONG");
            }
            case 434 -> {
                // Export .nbt, then import that file: a second item with the same size and blocks.
                var store = com.rustybuildit.library.LibraryStore.get();
                var hut = store.find(ClientBuild.libSelected);
                com.rustybuildit.client.TestHooks.libraryExportNbt();
                RustyBuildIt.LOG.info("SELFTEST export nbt status={} {}", ClientBuild.status, ClientBuild.statusOk ? "OK" : "WRONG");
                java.nio.file.Path out = store.exportsDir().resolve(ClientBuild.status.replaceAll("^.* to (\\S+\\.nbt) in .*$", "$1"));
                com.rustybuildit.client.TestHooks.libraryImport(java.util.List.of(out));
                var in = store.find(ClientBuild.libSelected);
                RustyBuildIt.LOG.info("SELFTEST import nbt status={} {}", ClientBuild.status, ClientBuild.statusOk && !in.id().equals(hut.id())
                        && in.sx() == hut.sx() && in.sy() == hut.sy() && in.sz() == hut.sz() && in.count() == hut.count() ? "OK" : "WRONG");
                RustyBuildIt.LOG.info("SELFTEST file window library loads {}", com.rustybuildit.client.TestHooks.filePickerLoads() ? "OK" : "WRONG");
            }
            case 438 -> shot(mc, "9b-library-nbt");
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
                RustyBuildIt.LOG.info("SELFTEST place status={} {}", ClientBuild.status, ClientBuild.statusOk ? "OK" : "WRONG");
                com.rustybuildit.client.TestHooks.librarySave("Selftest clip", true);
            }
            case 488 -> RustyBuildIt.LOG.info("SELFTEST save clipboard status={} {}", ClientBuild.status,
                    ClientBuild.statusOk && ClientBuild.status.startsWith("Saved \"Selftest clip\"") ? "OK" : "WRONG");
            // ---- Fill → AI, with a stand-in for Opus (no API call): a 4,000-operation design ----
            case 490 -> {
                mc.setScreen(null);
                BlockPos p = mc.player.blockPosition();
                ClientBuild.setSelection(new com.rustybuildit.edit.Box(p.getX() - 20, p.getY() - 3, p.getZ() + 6, 40, 20, 40));
                ClientBuild.section = ClientBuild.Section.FILL;
                ClientBuild.fillKind = ClientBuild.FillKind.AI;
                mc.setScreen(new BuildScreen());
                ((BuildScreen) mc.screen).showBuildForTest();
                try {
                    java.nio.file.Path png = java.nio.file.Path.of("selftest-ref.png"), jpg = java.nio.file.Path.of("selftest-ref.jpg");
                    var img = new java.awt.image.BufferedImage(3000, 2000, java.awt.image.BufferedImage.TYPE_INT_ARGB);
                    for (int x = 0; x < 3000; x += 7) for (int y = 0; y < 2000; y += 5) img.setRGB(x, y, 0xFF000000 | (x * 31 + y * 17));
                    javax.imageio.ImageIO.write(img, "png", png.toFile());
                    var rgb = new java.awt.image.BufferedImage(800, 600, java.awt.image.BufferedImage.TYPE_INT_RGB);
                    javax.imageio.ImageIO.write(rgb, "jpg", jpg.toFile());
                    ((BuildScreen) mc.screen).onFilesDrop(java.util.List.of(png, jpg));
                } catch (Exception ex) {
                    RustyBuildIt.LOG.info("SELFTEST images failed {} WRONG", ex.toString());
                }
                RustyBuildIt.LOG.info("SELFTEST images {} status={} {}", com.rustybuildit.client.AiFill.imageInfo(), ClientBuild.status,
                        com.rustybuildit.client.AiFill.imageInfo().size() == 2 ? "OK" : "WRONG");
                com.rustybuildit.client.AiFill.fake = req -> fakeDesign(req, aiRuns++ == 0 ? "Selftest grid" : "Selftest grid two");
                com.rustybuildit.client.AiFill.prompt = "a grid of wool";
            }
            case 500 -> shot(mc, "11-panel-ai");
            case 505 -> com.rustybuildit.client.AiFill.start(false);
            case 560 -> {
                shot(mc, "12-ai-built");
                var sel = ClientBuild.selection;
                var at = mc.level.getBlockState(new BlockPos(sel.x(), sel.y(), sel.z())).getBlock();
                var items = com.rustybuildit.library.LibraryStore.get().list();
                RustyBuildIt.LOG.info("SELFTEST ai status={} undo={} block={} library top={} plan={} {}", ClientBuild.status,
                        ClientBuild.undoLabel, at, items.get(0).name(), items.get(0).plan(),
                        "AI: Selftest grid".equals(ClientBuild.undoLabel) && at == net.minecraft.world.level.block.Blocks.WHITE_WOOL
                                && items.get(0).plan() && items.get(0).name().equals("Selftest grid") ? "OK" : "WRONG");
                RustyBuildIt.LOG.info("SELFTEST ai request: {}", lastRequest.replace("\n", " | ").substring(0, Math.min(400, lastRequest.length())));
            }
            case 570 -> com.rustybuildit.client.AiFill.start(true);
            case 640 -> {
                shot(mc, "13-ai-retried");
                RustyBuildIt.LOG.info("SELFTEST ai retry undo={} runs={} {}", ClientBuild.undoLabel, aiRuns,
                        "AI: Selftest grid two".equals(ClientBuild.undoLabel) && aiRuns == 2 && lastRequest.contains("(Make a different design from last time.)") ? "OK" : "WRONG");
            }
            // ---- corner in the air, numpad corner mode, hills, arrows, help ----
            case 645 -> {
                // B closes the panel after an AI build, and a rebuild of it arrives late.
                BuildScreen old = (BuildScreen) mc.screen;
                mc.setScreen(null);
                old.rebuildForTest();
                // Scrolled down to no speed at all.
                mc.player.getAbilities().setFlyingSpeed(0);
            }
            case 648 -> RustyBuildIt.LOG.info("SELFTEST after closing post-AI: input={} flySpeed={} {}", mc.player.input.getClass().getSimpleName(),
                    mc.player.getAbilities().getFlyingSpeed(),
                    !(mc.player.input instanceof PanelInput) && mc.player.getAbilities().getFlyingSpeed() > 0 ? "OK" : "WRONG");
            case 650 -> {
                mc.setScreen(null);
                mc.player.connection.sendCommand("time set noon");
                var eye = mc.gameRenderer.getMainCamera().getPosition();
                BlockPos air = com.rustybuildit.client.BuildInput.airPoint(mc, eye, new Vec3(1, 0, 0));
                ClientBuild.placeCornerAt(air, Direction.WEST);
                BlockPos got = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                RustyBuildIt.LOG.info("SELFTEST air corner {} from eye {} {}", got, eye, got.equals(air) ? "OK" : "WRONG");
                ClientBuild.numpadMovesCorner = true;
                ClientBuild.moveCorner(1, 5); // up 5
                ClientBuild.moveCorner(0, 2); // 2 to the left (south when facing west)
                BlockPos moved = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
                RustyBuildIt.LOG.info("SELFTEST numpad corner mode: {} -> {} text='{}' {}", got, moved,
                        com.rustybuildit.client.RustyBuildItClient.numpadModeText(),
                        moved.equals(got.above(5).south(2)) ? "OK" : "WRONG");
                ClientBuild.numpadMovesCorner = false;
                // A hills area in front of the player (looking west, a little down).
                BlockPos p = mc.player.blockPosition();
                int gx = p.getX() - 34, gz = p.getZ() - 12;
                int gy = mc.level.getHeight(net.minecraft.world.level.levelgen.Heightmap.Types.WORLD_SURFACE, gx, gz);
                while (gy > mc.level.getMinBuildHeight()) {
                    var st = mc.level.getBlockState(new BlockPos(gx, gy - 1, gz));
                    if (!st.isAir() && !st.is(net.minecraft.tags.BlockTags.LEAVES) && !st.is(net.minecraft.tags.BlockTags.LOGS)
                            && !st.getCollisionShape(mc.level, new BlockPos(gx, gy - 1, gz)).isEmpty()) break;
                    gy--;
                }
                floorY = gy;
                ClientBuild.setSelection(new com.rustybuildit.edit.Box(gx, gy, gz, 24, 20, 24));
                mc.player.setYRot(90);
                mc.player.setXRot(20);
                ClientBuild.send("clear"); // the trees, so the hills show
            }
            case 675 -> {
                var b = ClientBuild.selection;
                ClientBuild.setSelection(new com.rustybuildit.edit.Box(b.x(), floorY, b.z(), 24, 10, 24));
                CompoundTag t = new CompoundTag();
                t.putString("ground", "AUTO");
                t.putString("shape", "hills");
                t.putBoolean("onlyEmpty", true);
                ClientBuild.send("fill_land", t);
            }
            case 705 -> {
                var b = ClientBuild.selection;
                mc.player.connection.sendCommand("tp @s " + (b.x() + 12) + " " + (b.y() + 22) + " " + (b.z() + 44) + " facing "
                        + (b.x() + 12) + " " + b.y() + " " + (b.z() + 10));
            }
            case 720 -> {
                shot(mc, "14-hills");
                RustyBuildIt.LOG.info("SELFTEST hills status={} {}", ClientBuild.status, ClientBuild.statusOk ? "OK" : "WRONG");
            }
            case 725 -> {
                ClientBuild.section = ClientBuild.Section.SELECT;
                mc.setScreen(new BuildScreen());
                ((BuildScreen) mc.screen).showBuildForTest();
            }
            case 745 -> shot(mc, "15-select-arrows");
            case 750 -> { ClientBuild.section = ClientBuild.Section.FILL; ClientBuild.fillKind = ClientBuild.FillKind.LAND; ((BuildScreen) mc.screen).rebuildForTest(); }
            case 765 -> shot(mc, "16-fill-land");
            case 770 -> mc.setScreen(new com.rustybuildit.client.HelpScreen(mc.screen));
            case 790 -> shot(mc, "17-help");
            // ---- Places: list, saved spot, Fly there to the Nether and back ----
            case 800 -> {
                mc.setScreen(new BuildScreen());
                ((BuildScreen) mc.screen).showTabForTest(0);
                try {
                    var b = mc.player.blockPosition();
                    com.rustybuildit.client.Spots.add(new com.rustybuildit.client.Spots.Spot("Selftest base", "minecraft:overworld", b.getX(), b.getY(), b.getZ()));
                } catch (Exception ex) {
                    RustyBuildIt.LOG.info("SELFTEST spot save failed {} WRONG", ex.toString());
                }
                com.rustybuildit.client.TestHooks.requestPlaces();
            }
            case 830 -> {
                shot(mc, "18-places");
                var l = ClientBuild.places;
                java.util.Map<String, Integer> cats = new java.util.TreeMap<>();
                for (int i = 0; l != null && i < l.size(); i++) cats.merge(l.getCompound(i).getString("cat"), 1, Integer::sum);
                RustyBuildIt.LOG.info("SELFTEST places {} spots={} {}", cats, com.rustybuildit.client.Spots.list().size(),
                        l != null && cats.containsKey("spawn") && cats.containsKey("player") && !com.rustybuildit.client.Spots.list().isEmpty() ? "OK" : "WRONG");
                CompoundTag t = new CompoundTag();
                t.putString("dim", "minecraft:the_nether");
                t.putInt("x", mc.player.getBlockX() / 8);
                t.putInt("y", 80);
                t.putInt("z", mc.player.getBlockZ() / 8);
                t.putString("title", "the Nether");
                ClientBuild.send("teleport", t);
            }
            case 950 -> {
                shot(mc, "19-nether");
                RustyBuildIt.LOG.info("SELFTEST nether dim={} buildMode={} input={} screen={} {}", mc.level.dimension().location(),
                        com.rustybuildit.ClientState.buildMode(), mc.player.input.getClass().getSimpleName(),
                        mc.screen == null ? "none" : mc.screen.getClass().getSimpleName(),
                        mc.level.dimension() == net.minecraft.world.level.Level.NETHER && com.rustybuildit.ClientState.buildMode()
                                && !(mc.player.input instanceof PanelInput) ? "OK" : "WRONG");
                // Fly back to the selection (made in the Overworld) from the Nether.
                RustyBuildIt.LOG.info("SELFTEST fly to selection sent={} dim={}", com.rustybuildit.client.TestHooks.flyToSelection(), ClientBuild.selectionDim);
            }
            case 1070 -> {
                var b = ClientBuild.selection;
                Vec3 c = new Vec3(b.x() + b.sx() / 2.0, b.y() + b.sy() / 2.0, b.z() + b.sz() / 2.0);
                Vec3 eye = mc.player.getEyePosition();
                double angle = Math.toDegrees(Math.acos(mc.player.getLookAngle().dot(c.subtract(eye).normalize())));
                boolean outside = !b.aabb().contains(eye);
                RustyBuildIt.LOG.info("SELFTEST back at the selection dim={} at {} distance={} look-off={}° outside={} status={} {}",
                        mc.level.dimension().location(), mc.player.blockPosition(), String.format("%.1f", eye.distanceTo(c)),
                        String.format("%.1f", angle), outside, ClientBuild.status,
                        mc.level.dimension() == net.minecraft.world.level.Level.OVERWORLD && angle < 5 && outside && eye.distanceTo(c) < 40 ? "OK" : "WRONG");
            }
            case 1075 -> shot(mc, "19b-back-at-selection");
            // ---- Blocks: counts, outlines through walls ----
            case 1080 -> {
                mc.player.setXRot(60);
                mc.setScreen(new BuildScreen());
                ((BuildScreen) mc.screen).showTabForTest(1);
            }
            case 1100 -> shot(mc, "20-blocks");
            case 1101 -> RustyBuildIt.LOG.info("SELFTEST typeahead 'diamond o' -> {}", com.rustybuildit.client.TestHooks.blockSuggestions("diamond o"));
            case 1102 -> {
                var sug = com.rustybuildit.client.TestHooks.blockSuggestions("end stone br");
                RustyBuildIt.LOG.info("SELFTEST typeahead 'end stone br' -> {} {}", sug,
                        !sug.isEmpty() && sug.get(0).equals("minecraft:end_stone_bricks") ? "OK" : "WRONG");
            }
            case 1103 -> shot(mc, "20b-typeahead");
            case 1104 -> {
                var shown = com.rustybuildit.client.TestHooks.pickSuggestion();
                RustyBuildIt.LOG.info("SELFTEST picked {} list={} {}", com.rustybuildit.client.TestHooks.selectedBlock(), shown,
                        "minecraft:end_stone_bricks".equals(com.rustybuildit.client.TestHooks.selectedBlock())
                                && shown.contains("minecraft:end_stone_bricks") ? "OK" : "WRONG");
            }
            case 1105 -> {
                for (var b : new net.minecraft.world.level.block.Block[] {net.minecraft.world.level.block.Blocks.COAL_ORE,
                        net.minecraft.world.level.block.Blocks.IRON_ORE, net.minecraft.world.level.block.Blocks.COPPER_ORE,
                        net.minecraft.world.level.block.Blocks.DEEPSLATE_IRON_ORE, net.minecraft.world.level.block.Blocks.GOLD_ORE,
                        net.minecraft.world.level.block.Blocks.DEEPSLATE_DIAMOND_ORE, net.minecraft.world.level.block.Blocks.DIAMOND_ORE}) {
                    ClientBuild.outlined.add(b);
                }
                mc.setScreen(null);
            }
            case 1130 -> {
                shot(mc, "21-outlines");
                RustyBuildIt.LOG.info("SELFTEST outlines found={} {}", com.rustybuildit.client.TestHooks.outlinesFound(),
                        com.rustybuildit.client.TestHooks.outlinesFound() > 0 ? "OK" : "WRONG");
            }
            // ---- Fill → AI, Update existing blocks: a stone box gets one glass block ----
            case 1132 -> {
                ClientBuild.outlined.clear();
                BlockPos p = mc.player.blockPosition();
                ClientBuild.setSelection(new com.rustybuildit.edit.Box(p.getX() + 5, p.getY() - 2, p.getZ() - 3, 6, 5, 6));
                CompoundTag a = new CompoundTag();
                a.putString("block", "stone_bricks");
                ClientBuild.send("fill_block", a);
            }
            case 1145 -> {
                ClientBuild.section = ClientBuild.Section.FILL;
                ClientBuild.fillKind = ClientBuild.FillKind.AI;
                mc.setScreen(new BuildScreen());
                ((BuildScreen) mc.screen).showBuildForTest();
                boolean ticked = com.rustybuildit.client.TestHooks.press("Update existing blocks");
                RustyBuildIt.LOG.info("SELFTEST modify checkbox {}", ticked && com.rustybuildit.client.AiFill.modify ? "OK" : "WRONG");
                com.rustybuildit.client.AiFill.prompt = "add a window";
                com.rustybuildit.client.AiFill.fake = req -> {
                    lastRequest = req.describe();
                    return new com.rustybuildit.ai.OpusDesigner.Result(new com.rustybuildit.ai.Design("Selftest window", "One glass block.",
                            java.util.List.of(new com.rustybuildit.ai.Design.Op(com.rustybuildit.ai.Design.Kind.FILL, 0, 2, 2, 0, 2, 2, "minecraft:glass"))),
                            0, 100, 200, "selftest");
                };
            }
            case 1148 -> shot(mc, "22-ai-modify");
            case 1150 -> com.rustybuildit.client.AiFill.start(false);
            case 1190 -> {
                shot(mc, "23-ai-modified");
                checkModified(mc, "modify");
                lastRequest = "";
            }
            case 1195 -> com.rustybuildit.client.AiFill.start(true);
            // Retry must see the box as it was: whole, without the last run's glass.
            case 1240 -> checkModified(mc, "modify retry");
            // ---- The block you're aiming at, on light, mid, dark and see-through blocks ----
            case 1245 -> {
                BlockPos p = mc.player.blockPosition().above(20);
                targetRow = p;
                var server = mc.getSingleplayerServer();
                server.execute(() -> {
                    var level = server.getLevel(mc.level.dimension());
                    for (int i = 0; i < TARGETS.length; i++) {
                        for (int dx = 0; dx < 2; dx++) level.setBlockAndUpdate(p.offset(i * 3 + dx, 0, 5), TARGETS[i].defaultBlockState());
                    }
                });
                mc.player.setPos(p.getX() + 5.5, p.getY() + 1.5, p.getZ());
                mc.setScreen(null);
            }
            case 1265, 1275, 1285, 1295 -> aim(mc, targetRow.offset((t - 1265) / 10 * 3, 0, 5));
            case 1272, 1282, 1292, 1302 -> {
                int i = (t - 1272) / 10;
                BlockPos want = targetRow.offset(i * 3, 0, 5);
                var hit = com.rustybuildit.client.BuildInput.crosshairHit(mc);
                RustyBuildIt.LOG.info("SELFTEST aiming at {} {}", TARGETS[i], hit != null && hit.getBlockPos().equals(want) ? "OK" : "WRONG");
                shot(mc, "24-target-" + i);
            }
            // Aiming at the selection's anchor: it stays yellow.
            case 1305 -> {
                ClientBuild.setSelection(new com.rustybuildit.edit.Box(targetRow.getX() + 3, targetRow.getY(), targetRow.getZ() + 5, 2, 1, 1));
                aim(mc, ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing));
            }
            case 1312 -> shot(mc, "25-target-on-anchor");
            // Close up, the target is only outlined: 1.5 blocks away, 2.5 away, then with your head in the stone.
            case 1314 -> { ClientBuild.selection = null; near(mc, 1.5); }
            case 1324 -> nearShot(mc, "26-target-near", false);
            case 1325 -> near(mc, 2.5);
            case 1335 -> nearShot(mc, "27-target-third-block", true);
            case 1336 -> near(mc, -0.5);
            case 1346 -> nearShot(mc, "28-target-inside", false);
            default -> {
                if (t >= 1422) keySteps(mc, t - 1422);
                else if (t >= 1350 && Minecraft.ON_OSX) mouseSteps(mc, t - 1350);
            }
        }
    }

    private static final net.minecraft.world.level.block.Block[] TARGETS = {net.minecraft.world.level.block.Blocks.SNOW_BLOCK,
            net.minecraft.world.level.block.Blocks.STONE, net.minecraft.world.level.block.Blocks.BLACK_CONCRETE,
            net.minecraft.world.level.block.Blocks.GLASS};
    private static BlockPos targetRow;

    // ---- Editing keys (#24), pressed for real ----
    private record KeyStep(String name, int key, boolean cmd, boolean shift, Runnable before, java.util.function.BooleanSupplier check) {}

    private static java.util.List<KeyStep> keySteps;
    private static double keyX;

    private static KeyStep step(String name, int key, boolean cmd, boolean shift, java.util.function.BooleanSupplier check) {
        return new KeyStep(name, key, cmd, shift, () -> {}, check);
    }

    /** A mouse click with the panel closed, the way the game passes it on. */
    private static void click(int button) {
        net.minecraft.client.KeyMapping.click(com.mojang.blaze3d.platform.InputConstants.Type.MOUSE.getOrCreate(button));
    }

    private static BlockPos anchor() {
        return ClientBuild.selection == null ? null : ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
    }

    private static com.rustybuildit.edit.Box boxWas;
    private static float yawWas;
    private static BlockPos wantAnchor;

    /** Left never selects; right puts the anchor on the block, Alt+right in the air. Steps of 12 ticks. */
    private static void mouseSteps(Minecraft mc, int n) {
        int i = n / 12, k = n % 12;
        boolean panel = i >= 3;
        BlockPos stone = targetRow.offset(3, 0, 5);
        double mx = mc.getWindow().getGuiScaledWidth() * 0.7, my = mc.getWindow().getGuiScaledHeight() * 0.5;
        if (k == 0) {
            near(mc, 6);
            if (i == 0) ClientBuild.selection = null;
            if (i == 3) mc.setScreen(new BuildScreen());
            if (i == 2 || i == 5) MacKeys.alt(true);
            if (i == 3) selectStones();
            boxWas = ClientBuild.selection;
            yawWas = mc.player.getYRot();
        } else if (k == 5) {
            var eye = mc.gameRenderer.getMainCamera().getPosition();
            if (!panel) {
                wantAnchor = i == 2 ? com.rustybuildit.client.BuildInput.airPoint(mc, eye, new Vec3(0, 0, 1)) : stone.north();
                click(i == 0 ? 0 : 1);
            } else if (i == 3) {
                mc.screen.mouseClicked(mx, my, 0);
                mc.screen.mouseDragged(mx + 40, my, 0, 40, 0);
                mc.screen.mouseReleased(mx + 40, my, 0);
                // Nothing held any more: moving on doesn't turn.
                float turned = mc.player.getYRot();
                mc.screen.mouseDragged(mx + 80, my, 0, 40, 0);
                if (mc.player.getYRot() != turned) yawWas = mc.player.getYRot();
            } else {
                var hit = com.rustybuildit.client.BuildInput.mouseHit(mc, mx, my);
                wantAnchor = i == 5 ? com.rustybuildit.client.BuildInput.airPoint(mc, eye, com.rustybuildit.client.BuildInput.mouseDir(mc, mx, my))
                        : hit == null ? null : hit.getBlockPos().relative(hit.getDirection());
                mc.screen.mouseClicked(mx, my, 1);
                mc.screen.mouseDragged(mx + 40, my, 1, 40, 0);
                mc.screen.mouseReleased(mx + 40, my, 1);
            }
        } else if (k == 11) {
            if (i == 2 || i == 5) MacKeys.alt(false);
            boolean same = java.util.Objects.equals(boxWas, ClientBuild.selection), turned = mc.player.getYRot() != yawWas;
            boolean ok = switch (i) {
                case 0 -> ClientBuild.selection == null;
                case 3 -> same && turned;
                default -> wantAnchor != null && wantAnchor.equals(anchor()) && !turned;
            };
            String[] names = {"closed: left never selects", "closed: right sets the anchor", "closed: Alt+right, in the air",
                    "panel: left-drag looks, never selects", "panel: right sets the anchor", "panel: Alt+right, in the air"};
            RustyBuildIt.LOG.info("SELFTEST mouse {} want={} anchor={} turned={} {}", names[i], wantAnchor, anchor(), turned, ok ? "OK" : "WRONG");
            if (i == 5) mc.setScreen(null);
        }
    }

    /** Whether the two stones in the row are there (or both gone). */
    private static boolean stones(boolean there) {
        var level = Minecraft.getInstance().level;
        for (int i = 3; i < 5; i++) {
            if (level.getBlockState(targetRow.offset(i, 0, 5)).is(net.minecraft.world.level.block.Blocks.STONE) != there) return false;
        }
        return true;
    }

    private static void selectStones() {
        ClientBuild.setSelection(new com.rustybuildit.edit.Box(targetRow.getX() + 3, targetRow.getY(), targetRow.getZ() + 5, 2, 1, 1));
    }

    private static void addEdits(Minecraft mc, String where) {
        keySteps.add(new KeyStep(where + " Cmd+C copies", MacKeys.C, true, false, () -> { selectStones(); ClientBuild.clipSize = null; },
                () -> stones(true) && ClientBuild.clipSize != null && ClientBuild.clipCount == 2));
        keySteps.add(step(where + " Cmd+X cuts", MacKeys.X, true, false, () -> stones(false)));
        keySteps.add(step(where + " Cmd+Z undoes", MacKeys.Z, true, false, () -> stones(true)));
        keySteps.add(step(where + " Cmd+Y redoes", MacKeys.Y, true, false, () -> stones(false)));
        keySteps.add(step(where + " Cmd+Shift+Z does nothing", MacKeys.Z, true, true, () -> stones(false)));
        keySteps.add(step(where + " Cmd+V pastes", MacKeys.V, true, false, () -> stones(true)));
        keySteps.add(step(where + " Del clears", MacKeys.DELETE, false, false, () -> stones(false)));
        keySteps.add(step(where + " Cmd+Z undoes", MacKeys.Z, true, false, () -> stones(true)));
        keySteps.add(step(where + " Backspace clears", MacKeys.BACKSPACE, false, false, () -> stones(false)));
        keySteps.add(step(where + " Cmd+Z undoes", MacKeys.Z, true, false, () -> stones(true)));
        keySteps.add(new KeyStep(where + " Cmd+D deselects, no flying right", MacKeys.D, true, false, () -> keyX = mc.player.getX(),
                () -> ClientBuild.selection == null && Math.abs(mc.player.getX() - keyX) < 0.01));
        keySteps.add(step(where + " Del with nothing selected", MacKeys.DELETE, false, false, () -> stones(true)));
    }

    private static void keySteps(Minecraft mc, int n) {
        if (keySteps == null) {
            keySteps = new java.util.ArrayList<>();
            mc.options.pauseOnLostFocus = false; // another window in front would stop the flying
            if (Minecraft.ON_OSX) {
                near(mc, 3);
                addEdits(mc, "closed:");
                keySteps.add(new KeyStep("closed: D still flies right", MacKeys.D, false, false, () -> { selectStones(); keyX = mc.player.getX(); },
                        () -> ClientBuild.selection != null && Math.abs(mc.player.getX() - keyX) > 0.05));
                int open = keySteps.size();
                addEdits(mc, "panel:");
                KeyStep first = keySteps.get(open);
                keySteps.set(open, new KeyStep(first.name(), first.key(), first.cmd(), first.shift(), () -> {
                    mc.setScreen(new BuildScreen());
                    ((BuildScreen) mc.screen).showBuildForTest();
                    first.before().run();
                }, first.check()));
                keySteps.add(new KeyStep("typing: Cmd+X leaves the blocks alone", MacKeys.X, true, false, () -> {
                    selectStones();
                    for (var c : mc.screen.children()) {
                        if (c instanceof net.minecraft.client.gui.components.EditBox b) { mc.screen.setFocused(b); break; }
                    }
                }, () -> stones(true) && mc.screen.getFocused() instanceof net.minecraft.client.gui.components.EditBox));
                keySteps.add(step("typing: Backspace leaves the blocks alone", MacKeys.BACKSPACE, false, false, () -> stones(true)));
                keySteps.add(new KeyStep("creative: Cmd+X does nothing", MacKeys.X, true, false, () -> {
                    mc.setScreen(null);
                    selectStones();
                    com.rustybuildit.ClientState.setBuildMode(false);
                }, () -> stones(true)));
            }
        }
        int i = n / 12;
        if (i >= keySteps.size()) {
            if (n % 12 == 0) { for (var k : new net.minecraft.client.KeyMapping[] {com.rustybuildit.client.Shortcuts.DESELECT, com.rustybuildit.client.Shortcuts.REDO, com.rustybuildit.client.Shortcuts.CLEAR, com.rustybuildit.client.Shortcuts.CLEAR_2}) RustyBuildIt.LOG.info("SELFTEST key name {} = {}", k.getName(), com.rustybuildit.client.RustyBuildItClient.keyName(k)); RustyBuildIt.LOG.info("SELFTEST done"); mc.stop(); }
            return;
        }
        KeyStep s = keySteps.get(i);
        switch (n % 12) {
            case 0 -> s.before().run();
            case 1 -> MacKeys.down(s.key(), s.cmd(), s.shift());
            case 4 -> MacKeys.up(s.key(), s.cmd(), s.shift());
            case 11 -> RustyBuildIt.LOG.info("SELFTEST key {} status=\"{}\" {}", s.name(), ClientBuild.status, s.check().getAsBoolean() ? "OK" : "WRONG");
            default -> {}
        }
    }

    /** Puts your eyes this far in front of the stone in the row, looking at it. */
    private static void near(Minecraft mc, double gap) {
        BlockPos at = targetRow.offset(3, 0, 5);
        mc.player.setPos(at.getX() + 0.5, at.getY() + 0.5 - mc.player.getEyeHeight(), at.getZ() - gap);
        mc.player.setYRot(0);
        mc.player.setXRot(0);
    }

    private static void nearShot(Minecraft mc, String name, boolean faces) {
        var hit = com.rustybuildit.client.BuildInput.crosshairHit(mc);
        Vec3 eye = mc.gameRenderer.getMainCamera().getPosition();
        boolean got = hit != null && com.rustybuildit.client.SelectionRenderer.targetFaces(eye, hit.getBlockPos());
        RustyBuildIt.LOG.info("SELFTEST {} hit={} faces={} {}", name, hit == null ? null : hit.getBlockPos().subtract(targetRow), got, got == faces ? "OK" : "WRONG");
        shot(mc, name);
    }

    private static void aim(Minecraft mc, BlockPos at) {
        mc.player.lookAt(net.minecraft.commands.arguments.EntityAnchorArgument.Anchor.EYES, Vec3.atCenterOf(at));
    }

    private static java.util.function.Predicate<net.minecraft.client.KeyMapping> realKeyDown;
    private static Vec3 start;
    private static int aiRuns, floorY;
    private static int moveFrom;
    private static String lastRequest = "";

    /** Stands in for Opus: 4,000 one-block fills in 16 wool colours, plus a flight of stairs. */
    private static com.rustybuildit.ai.OpusDesigner.Result fakeDesign(com.rustybuildit.ai.DesignRequest req, String title) {
        lastRequest = req.describe();
        String[] colors = {"white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray",
                "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"};
        java.util.List<com.rustybuildit.ai.Design.Op> ops = new java.util.ArrayList<>();
        for (int i = 0; i < 3999; i++) {
            int x = i % 40, z = (i / 40) % 40, y = i / 1600;
            ops.add(new com.rustybuildit.ai.Design.Op(com.rustybuildit.ai.Design.Kind.FILL, x, y, z, x, y, z,
                    "minecraft:" + colors[(x + z) % 16] + "_wool"));
        }
        ops.add(new com.rustybuildit.ai.Design.Op(com.rustybuildit.ai.Design.Kind.STAIRS, 5, 3, 5, 6, 8, 5,
                "minecraft:oak_stairs[facing=south,half=bottom,shape=straight]"));
        var d = new com.rustybuildit.ai.Design(title, "A stand-in design for the self-test.", ops).sanitize(req.w(), req.h(), req.d()).design();
        return new com.rustybuildit.ai.OpusDesigner.Result(d, 0, 100, 200, "selftest");
    }

    private static void checkModified(Minecraft mc, String what) {
        var s = ClientBuild.selection;
        var glass = mc.level.getBlockState(new BlockPos(s.x(), s.y() + 2, s.z() + 2)).getBlock();
        var kept = mc.level.getBlockState(new BlockPos(s.x(), s.y(), s.z())).getBlock();
        var item = com.rustybuildit.library.LibraryStore.get().list().get(0);
        boolean ok = lastRequest.contains("\nminecraft:stone_bricks: 0,0,0..5,4,5\n") && !lastRequest.contains("minecraft:glass")
                && glass == net.minecraft.world.level.block.Blocks.GLASS && kept == net.minecraft.world.level.block.Blocks.STONE_BRICKS
                && item.name().equals("Selftest window") && item.count() == 180;
        RustyBuildIt.LOG.info("SELFTEST {} glass={} kept={} library={} ({} blocks) undo={} {}", what, glass, kept, item.name(), item.count(),
                ClientBuild.undoLabel, ok ? "OK" : "WRONG");
    }

    /** For each facing, the clicked corner must come back as the box's lower front right corner. */
    private static void checkCornerMath() {
        BlockPos a = new BlockPos(10, 64, -5);
        for (Direction f : Direction.Plane.HORIZONTAL) {
            var box = ClientBuild.boxFromForTest(a, f, 4, 3, 6);
            BlockPos back = ClientBuild.anchorOf(box, f);
            // Width runs to the player's left, depth away from them.
            BlockPos farLeft = a.relative(f.getCounterClockWise(), 3).relative(f, 5);
            boolean inside = box.aabb().contains(Vec3.atCenterOf(farLeft));
            RustyBuildIt.LOG.info("SELFTEST corner math facing={} box={} {}", f, box, back.equals(a) && inside ? "OK" : "WRONG");
        }
        // Size fields (#16): changing X, Y or Z keeps the anchor and grows the box away from it.
        Direction was = ClientBuild.facing;
        for (Direction f : Direction.Plane.HORIZONTAL) {
            ClientBuild.facing = f;
            ClientBuild.setSelection(ClientBuild.boxFromForTest(a, f, 4, 3, 6));
            boolean ok = true;
            StringBuilder seen = new StringBuilder();
            for (int axis = 0; axis < 3; axis++) {
                for (int d : new int[] {+3, -2}) {
                    var before = ClientBuild.selection;
                    int[] want = {before.sx(), before.sy(), before.sz()};
                    want[axis] += d;
                    ClientBuild.setWorldSize(before, axis, want[axis]);
                    var after = ClientBuild.selection;
                    int[] anchor = ClientBuild.anchorXyz(after);
                    boolean same = anchor[0] == a.getX() && anchor[1] == a.getY() && anchor[2] == a.getZ();
                    boolean sized = after.sx() == want[0] && after.sy() == want[1] && after.sz() == want[2];
                    if (!same || !sized) { ok = false; seen.append(" axis").append(axis).append(d > 0 ? "+" : "").append(d).append("->").append(after); }
                }
            }
            RustyBuildIt.LOG.info("SELFTEST size keeps anchor facing={} final={}{} {}", f, ClientBuild.selection, seen, ok ? "OK" : "WRONG");
        }
        ClientBuild.facing = was;
        ClientBuild.setSelection(null);
    }

    private static void shot(Minecraft mc, String name) {
        Screenshot.grab(mc.gameDirectory, name + ".png", mc.getMainRenderTarget(), m -> {});
    }

    private ClientSelfTest() {}
}
