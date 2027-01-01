package com.rustybuildit.test;

import com.rustybuildit.BuildMode;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.edit.Box;
import com.rustybuildit.edit.Clip;
import com.rustybuildit.edit.EditService;
import com.rustybuildit.library.LibraryStore;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.Vec3i;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.TagParser;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.util.datafix.DataFixers;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.StairBlock;
import net.minecraft.world.level.block.entity.ChestBlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructurePlaceSettings;
import net.minecraft.world.level.levelgen.structure.templatesystem.StructureTemplate;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class LibraryTests {

    private static ServerPlayer builder(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        return p;
    }

    private static Box box(GameTestHelper h, int x, int y, int z, int sx, int sy, int sz) {
        BlockPos a = h.absolutePos(new BlockPos(x, y, z));
        return new Box(a.getX(), a.getY(), a.getZ(), sx, sy, sz);
    }

    private static CompoundTag op(GameTestHelper h, ServerPlayer p, String op, Box sel, CompoundTag args) {
        if (sel != null) args.put("sel", sel.save());
        EditService.handle(p, op, args);
        if (!EditService.lastResult.ok()) h.fail(op + " failed: " + EditService.lastResult.message());
        return EditService.lastResult.info();
    }

    private static void expect(GameTestHelper h, int x, int y, int z, BlockState s, String step) {
        BlockState got = h.getBlockState(new BlockPos(x, y, z));
        if (got != s) h.fail(step + ": at " + x + "," + y + "," + z + " expected " + s + " got " + got);
    }

    private static BlockState stairs(Direction d) {
        return Blocks.OAK_STAIRS.defaultBlockState().setValue(StairBlock.FACING, d);
    }

    /** Two stone, a north-facing stair and a chest holding a diamond, at (1..2, 1..2, 1). */
    private static void buildHut(GameTestHelper h) {
        h.setBlock(new BlockPos(1, 1, 1), Blocks.STONE);
        h.setBlock(new BlockPos(2, 1, 1), Blocks.STONE);
        h.setBlock(new BlockPos(1, 2, 1), stairs(Direction.NORTH));
        h.setBlock(new BlockPos(2, 2, 1), Blocks.CHEST);
        ((ChestBlockEntity) h.getBlockEntity(new BlockPos(2, 2, 1))).setItem(0, new ItemStack(Items.DIAMOND, 3));
    }

    private static String save(GameTestHelper h, ServerPlayer p, String name) {
        CompoundTag a = new CompoundTag();
        a.putString("name", name);
        // A bigger box than the build: the air around it is cropped off.
        CompoundTag info = op(h, p, "lib_save", box(h, 1, 1, 1, 4, 3, 3), a);
        return info.getString("saved");
    }

    @GameTest(template = "empty_large")
    public static void saveAndPlaceRotated(GameTestHelper h) {
        ServerPlayer p = builder(h);
        buildHut(h);
        String id = save(h, p, "Test hut");
        LibraryStore.Item item = LibraryStore.get().find(id);
        if (item == null) h.fail("saved item not found");
        if (item.sx() != 2 || item.sy() != 2 || item.sz() != 1 || item.count() != 4) {
            h.fail("saved size/count " + item.sx() + "x" + item.sy() + "x" + item.sz() + " / " + item.count());
        }
        // Place it turned 90° clockwise at a one-block selection at (6,1,6), facing north: it
        // grows from that corner away (north, -z): it fills x 6, z 5..6.
        CompoundTag a = new CompoundTag();
        a.putString("id", id);
        a.putInt("turns", 1);
        a.putInt("facing", Direction.NORTH.get2DDataValue());
        a.putBoolean("skipAir", true);
        CompoundTag info = op(h, p, "lib_place", box(h, 6, 1, 6, 1, 1, 1), a);
        expect(h, 6, 1, 5, Blocks.STONE.defaultBlockState(), "stone");
        expect(h, 6, 1, 6, Blocks.STONE.defaultBlockState(), "stone");
        expect(h, 6, 2, 5, stairs(Direction.EAST), "stair turned to face east");
        if (!h.getBlockState(new BlockPos(6, 2, 6)).is(Blocks.CHEST)) h.fail("chest missing");
        ItemStack in = ((ChestBlockEntity) h.getBlockEntity(new BlockPos(6, 2, 6))).getItem(0);
        if (!in.is(Items.DIAMOND) || in.getCount() != 3) h.fail("chest contents lost: " + in);
        Box sel = Box.load(info, "sel");
        if (sel == null || sel.sx() != 1 || sel.sy() != 2 || sel.sz() != 2) h.fail("selection should cover the placed item: " + sel);
        op(h, p, "undo", null, new CompoundTag());
        expect(h, 6, 2, 5, Blocks.AIR.defaultBlockState(), "undo");
        h.succeed();
    }

    @GameTest(template = "empty_large")
    public static void exportAndImport(GameTestHelper h) throws Exception {
        ServerPlayer p = builder(h);
        buildHut(h);
        String id = save(h, p, "Export me");
        Path zip = LibraryStore.get().export(List.of(id), "Export me");
        LibraryStore other = new LibraryStore(Files.createTempDirectory("rustybuildit-lib"));
        LibraryStore.ImportResult r = other.importZip(zip);
        if (r.added() != 1 || !r.damaged().isEmpty()) h.fail("import " + r);
        if (other.importZip(zip).skipped() != 1) h.fail("re-import should skip the item already there");
        var blocks = h.getLevel().registryAccess().lookupOrThrow(Registries.BLOCK);
        Clip a = LibraryStore.get().load(id, blocks, null), b = other.load(id, blocks, null);
        for (int i = 0; i < a.volume(); i++) if (a.state(i) != b.state(i)) h.fail("block " + i + " differs after import");
        if (b.blockEntities().size() != 1) h.fail("chest data lost in export/import");
        if (!"Export me".equals(other.find(id).name())) h.fail("name lost");
        h.succeed();
    }

    @GameTest(template = "empty_large")
    public static void importWebsiteBackup(GameTestHelper h) throws Exception {
        // Made by the website's own exportLibrary (web/src/library/backup.ts).
        Path zip = Files.createTempFile("web-backup", ".zip");
        try (InputStream in = LibraryTests.class.getResourceAsStream("/rustybuildit-test/web-backup.zip")) {
            Files.copy(in, zip, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
        LibraryStore store = new LibraryStore(Files.createTempDirectory("rustybuildit-lib"));
        LibraryStore.ImportResult r = store.importZip(zip);
        if (r.added() != 1) h.fail("import " + r);
        LibraryStore.Item item = store.find("web-test-item-1");
        if (item == null || !item.name().equals("Web stair test") || item.count() != 7 || !item.plan()) h.fail("meta " + item);
        if (!item.raw().get("thumb").getAsString().startsWith("data:image/png")) h.fail("thumbnail dropped");
        List<String> unknown = new ArrayList<>();
        Clip c = store.load(item.id(), h.getLevel().registryAccess().lookupOrThrow(Registries.BLOCK), unknown);
        if (!unknown.isEmpty()) h.fail("unknown blocks " + unknown);
        if (c.state(c.index(1, 1, 0)) != stairs(Direction.NORTH)) h.fail("stair: " + c.state(c.index(1, 1, 0)));
        if (c.state(c.index(2, 0, 1)) != Blocks.STONE.defaultBlockState()) h.fail("stone floor");
        if (c.count() != 7) h.fail("count " + c.count());
        h.succeed();
    }

    @GameTest(template = "empty_large")
    public static void refusesBadZip(GameTestHelper h) throws Exception {
        Path notZip = Files.createTempFile("bad", ".zip");
        Files.writeString(notZip, "hello");
        LibraryStore store = new LibraryStore(Files.createTempDirectory("rustybuildit-lib"));
        try {
            store.importZip(notZip);
            h.fail("a text file was accepted");
        } catch (java.io.IOException e) {
            if (!e.getMessage().contains("Rusty Build It")) h.fail("unhelpful message: " + e.getMessage());
        }
        h.succeed();
    }

    /** Save Clipboard: saves what was copied, as copied; it needs a name and a clipboard. */
    @GameTest(template = "empty_large")
    public static void savesClipboard(GameTestHelper h) {
        ServerPlayer p = builder(h);
        buildHut(h);
        CompoundTag named = new CompoundTag();
        named.putString("name", "Clip hut");
        EditService.handle(p, "lib_save_clip", named.copy());
        if (EditService.lastResult.ok()) h.fail("Save Clipboard with nothing copied should be refused");
        op(h, p, "copy", box(h, 1, 1, 1, 4, 3, 3), new CompoundTag());
        CompoundTag blank = new CompoundTag();
        blank.putString("name", "  ");
        EditService.handle(p, "lib_save_clip", blank);
        if (EditService.lastResult.ok()) h.fail("Save Clipboard with no name should be refused");
        EditService.handle(p, "lib_save", blank.copy());
        if (EditService.lastResult.ok()) h.fail("Save Selection with no name should be refused");
        // Copying again elsewhere must not matter: the clipboard is what's saved, not the selection.
        String id = op(h, p, "lib_save_clip", box(h, 6, 1, 6, 2, 2, 2), named).getString("saved");
        LibraryStore.Item it = LibraryStore.get().find(id);
        if (it == null) h.fail("saved item not found");
        if (!it.name().equals("Clip hut")) h.fail("name " + it.name());
        // The hut is 2 wide, 2 high, 1 deep once the air around it is trimmed.
        if (it.sx() != 2 || it.sy() != 2 || it.sz() != 1) h.fail("size " + it.sx() + "×" + it.sy() + "×" + it.sz());
        if (it.count() != 4) h.fail("count " + it.count());
        try {
            LibraryStore.get().delete(id);
        } catch (Exception e) {
            h.fail("cleanup: " + e.getMessage());
        }
        h.succeed();
    }

    // ---- .nbt structure files ----

    private static LibraryStore tempStore() throws Exception {
        return new LibraryStore(Files.createTempDirectory("rustybuildit-lib").resolve("library"));
    }

    private static HolderLookup<Block> blocks(GameTestHelper h) {
        return h.getLevel().registryAccess().lookupOrThrow(Registries.BLOCK);
    }

    private static CompoundTag nbt(String snbt) throws Exception {
        return TagParser.parseTag(snbt);
    }

    private static Path file(String name, CompoundTag t) throws Exception {
        Path f = Files.createTempDirectory("rustybuildit-nbt").resolve(name);
        NbtIo.writeCompressed(t, f);
        return f;
    }

    /** Exports go to Documents, where people can see them, or to the home folder if there's no Documents. */
    @GameTest(template = "empty_large")
    public static void exportsGoToDocuments(GameTestHelper h) throws Exception {
        Path home = Files.createTempDirectory("rustybuildit-home");
        if (!LibraryStore.defaultExportsDir(home).equals(home)) h.fail("no Documents: should be the home folder");
        Path docs = Files.createDirectory(home.resolve("Documents"));
        if (!LibraryStore.defaultExportsDir(home).equals(docs)) h.fail("should be Documents");
        buildHut(h);
        LibraryStore store = new LibraryStore(home.resolve("lib"), LibraryStore.defaultExportsDir(home));
        String id = store.save("Hut", Clip.read(h.getLevel(), box(h, 1, 1, 1, 2, 2, 1)), null).id();
        if (!store.exportNbt(id, blocks(h)).file().getParent().equals(docs)) h.fail(".nbt isn't in Documents");
        if (!store.export(null, "library").getParent().equals(docs)) h.fail("backup isn't in Documents");
        h.succeed();
    }

    /** The cases in shared/tests/selection-box.json, which the website's tests use too. */
    @GameTest(template = "empty")
    public static void sharedSelectionBox(GameTestHelper h) throws Exception {
        try (var in = LibraryTests.class.getResourceAsStream("/rustybuildit-test/shared/selection-box.json")) {
            var cases = com.google.gson.JsonParser.parseReader(new java.io.InputStreamReader(in, java.nio.charset.StandardCharsets.UTF_8))
                    .getAsJsonObject().getAsJsonArray("cases");
            for (var e : cases) {
                var c = e.getAsJsonObject();
                Direction f = Direction.byName(c.get("facing").getAsString());
                int[] a = ints(c.get("anchor")), size = ints(c.get("size")), box = ints(c.get("box"));
                Box b = Box.fromCorner(new BlockPos(a[0], a[1], a[2]), f, size[0], size[1], size[2]);
                if (!b.equals(new Box(box[0], box[1], box[2], box[3], box[4], box[5]))) h.fail(c + " gave " + b);
                if (!b.corner(f).equals(new BlockPos(a[0], a[1], a[2]))) h.fail(c + " anchor " + b.corner(f));
                if (!java.util.Arrays.equals(b.relDims(f), size)) h.fail(c + " size");
                if (b.corners().size() != c.get("corners").getAsInt()) h.fail(c + " corners " + b.corners().size());
                int[] ps = ints(c.getAsJsonObject("place").get("size")), pb = ints(c.getAsJsonObject("place").get("box"));
                Box p = b.placeAtCorner(f, ps[0], ps[1], ps[2]);
                if (!p.equals(new Box(pb[0], pb[1], pb[2], pb[3], pb[4], pb[5]))) h.fail(c + " placed at " + p);
            }
        }
        h.succeed();
    }

    private static int[] ints(com.google.gson.JsonElement e) {
        return e.getAsJsonArray().asList().stream().mapToInt(com.google.gson.JsonElement::getAsInt).toArray();
    }

    /** The selection's corner blocks: each once, however thin the box is. */
    @GameTest(template = "empty_large")
    public static void cornerBlocks(GameTestHelper h) {
        int[][] sizes = {{1, 1, 1, 1}, {1, 1, 5, 2}, {1, 4, 5, 4}, {2, 2, 2, 8}, {9, 4, 5, 8}};
        for (int[] s : sizes) {
            Box b = new Box(-3, 70, 8, s[0], s[1], s[2]);
            var c = b.corners();
            if (c.size() != s[3]) h.fail(b.describe() + " has " + c.size() + " corners, not " + s[3]);
            for (Direction f : Direction.Plane.HORIZONTAL) {
                if (!c.contains(b.corner(f))) h.fail(b.describe() + ": the anchor isn't one of the corners facing " + f);
            }
        }
        h.succeed();
    }

    /** Minecraft itself loads and places a file we exported: states, chest contents, and gaps left alone. */
    @GameTest(template = "empty_large")
    public static void minecraftLoadsExportedNbt(GameTestHelper h) throws Exception {
        buildHut(h);
        Clip hut = Clip.read(h.getLevel(), box(h, 1, 1, 1, 2, 2, 1));
        BlockState[] states = new BlockState[4];
        for (int i = 0; i < 4; i++) states[i] = i == 1 ? null : hut.state(i); // a gap at (1,0,0)
        LibraryStore store = tempStore();
        String id = store.save("My Hut #1!", new Clip(2, 2, 1, states, hut.blockEntities()), null).id();
        Path f = store.exportNbt(id, blocks(h)).file();
        if (!f.getFileName().toString().equals("my_hut_1.nbt")) h.fail("file name " + f.getFileName());
        if (store.exportNbt(id, blocks(h)).file().equals(f)) h.fail("a second export replaced the first");
        CompoundTag root = NbtIo.readCompressed(f, NbtAccounter.unlimitedHeap());
        if (!root.contains("DataVersion")) h.fail("no DataVersion");
        StructureTemplate t = h.getLevel().getServer().getStructureManager().readStructure(root);
        if (t.getSize().getX() != 2 || t.getSize().getY() != 2 || t.getSize().getZ() != 1) h.fail("size " + t.getSize());
        h.setBlock(new BlockPos(7, 1, 6), Blocks.GOLD_BLOCK); // where the gap goes
        BlockPos at = h.absolutePos(new BlockPos(6, 1, 6));
        t.placeInWorld(h.getLevel(), at, at, new StructurePlaceSettings(), h.getLevel().getRandom(), 2);
        expect(h, 6, 1, 6, Blocks.STONE.defaultBlockState(), "stone");
        expect(h, 7, 1, 6, Blocks.GOLD_BLOCK.defaultBlockState(), "gap");
        expect(h, 6, 2, 6, stairs(Direction.NORTH), "stair");
        ItemStack in = ((ChestBlockEntity) h.getBlockEntity(new BlockPos(7, 2, 6))).getItem(0);
        if (!in.is(Items.DIAMOND) || in.getCount() != 3) h.fail("chest contents lost: " + in);
        h.succeed();
    }

    /** A file saved by Minecraft's own structure code comes in whole, and only once. */
    @GameTest(template = "empty_large")
    public static void importsMinecraftNbt(GameTestHelper h) throws Exception {
        buildHut(h);
        StructureTemplate t = new StructureTemplate();
        t.fillFromWorld(h.getLevel(), h.absolutePos(new BlockPos(1, 1, 1)), new Vec3i(4, 3, 3), false, Blocks.STRUCTURE_VOID);
        Path f = file("oak_hut.nbt", NbtUtils.addCurrentDataVersion(t.save(new CompoundTag())));
        LibraryStore store = tempStore();
        LibraryStore.NbtImport r = store.importNbt(f, DataFixers.getDataFixer());
        if (r.item() == null || !r.item().name().equals("oak hut") || !r.unknown().isEmpty()) h.fail("import " + r);
        if (r.item().sx() != 4 || r.item().sy() != 3 || r.item().sz() != 3 || r.item().count() != 4) h.fail("size/count " + r.item());
        Clip c = store.load(r.item().id(), blocks(h), null);
        Clip want = Clip.read(h.getLevel(), box(h, 1, 1, 1, 4, 3, 3));
        for (int i = 0; i < want.volume(); i++) if (c.state(i) != want.state(i)) h.fail("block " + i + " " + c.state(i));
        if (!c.blockEntities().equals(want.blockEntities())) h.fail("chest data " + c.blockEntities());
        if (store.importNbt(f, DataFixers.getDataFixer()).item() != null || store.list().size() != 1) h.fail("imported twice");
        h.succeed();
    }

    /**
     * A file the website exported (shared/tests/website-build.nbt, which its own tests check it
     * still writes): Minecraft can place it and the Library can import it.
     */
    @GameTest(template = "empty_large")
    public static void loadsWebsiteNbt(GameTestHelper h) throws Exception {
        CompoundTag root;
        try (InputStream in = LibraryTests.class.getResourceAsStream("/rustybuildit-test/shared/website-build.nbt")) {
            root = NbtIo.readCompressed(in, NbtAccounter.unlimitedHeap());
        }
        BlockState log = Blocks.OAK_LOG.defaultBlockState().setValue(net.minecraft.world.level.block.RotatedPillarBlock.AXIS, Direction.Axis.X);
        h.setBlock(new BlockPos(6, 1, 5), Blocks.GOLD_BLOCK); // where the gap goes
        h.setBlock(new BlockPos(5, 2, 5), Blocks.GOLD_BLOCK); // where the air goes
        StructureTemplate t = h.getLevel().getServer().getStructureManager().readStructure(root);
        BlockPos at = h.absolutePos(new BlockPos(5, 1, 5));
        t.placeInWorld(h.getLevel(), at, at, new StructurePlaceSettings(), h.getLevel().getRandom(), 2);
        expect(h, 5, 1, 5, Blocks.STONE.defaultBlockState(), "stone");
        expect(h, 6, 1, 5, Blocks.GOLD_BLOCK.defaultBlockState(), "gap");
        expect(h, 7, 1, 5, log, "log");
        expect(h, 5, 2, 5, Blocks.AIR.defaultBlockState(), "air");
        expect(h, 7, 2, 6, stairs(Direction.EAST), "stair");

        LibraryStore store = tempStore();
        LibraryStore.NbtImport r = store.importNbt(file("website.nbt", root), DataFixers.getDataFixer());
        if (r.item().sx() != 3 || r.item().sy() != 2 || r.item().sz() != 2 || !r.unknown().isEmpty()) h.fail("import " + r);
        Clip c = store.load(r.item().id(), blocks(h), null);
        if (c.state(1) != null || c.state(2) != log || c.state(11) != stairs(Direction.EAST)) h.fail("library blocks");
        h.succeed();
    }

    /** Older files are updated, structure voids are gaps, and unknown blocks and entities are reported. */
    @GameTest(template = "empty_large")
    public static void importsOldAndModdedNbt(GameTestHelper h) throws Exception {
        CompoundTag old = nbt("{DataVersion:2586,size:[3,1,1],entities:[{pos:[0.5d,0d,0.5d],blockPos:[0,0,0],nbt:{id:\"minecraft:pig\"}}],"
                + "palette:[{Name:\"minecraft:grass_path\"},{Name:\"minecraft:structure_void\"},{Name:\"nosuchmod:gizmo\"}],"
                + "blocks:[{pos:[0,0,0],state:0},{pos:[1,0,0],state:1},{pos:[2,0,0],state:2}]}");
        LibraryStore store = tempStore();
        LibraryStore.NbtImport r = store.importNbt(file("old.nbt", old), DataFixers.getDataFixer());
        Clip c = store.load(r.item().id(), blocks(h), null);
        if (c.state(0) != Blocks.DIRT_PATH.defaultBlockState()) h.fail("grass_path should become dirt_path: " + c.state(0));
        if (c.state(1) != null) h.fail("structure void should be a gap: " + c.state(1));
        if (!c.state(2).isAir() || !r.unknown().equals(List.of("nosuchmod:gizmo"))) h.fail("unknown " + r.unknown());
        if (r.entities() != 1) h.fail("entities " + r.entities());
        h.succeed();
    }

    @GameTest(template = "empty_large")
    public static void refusesBadNbt(GameTestHelper h) throws Exception {
        Path text = Files.createTempFile("bad", ".nbt");
        Files.writeString(text, "hello");
        String stone = "palette:[{Name:\"minecraft:stone\"}],";
        var bad = new java.util.LinkedHashMap<String, Path>();
        bad.put("readable", text);
        bad.put("isn't a Minecraft structure", file("player.nbt", nbt("{Health:20.0f}")));
        bad.put("too big", file("big.nbt", nbt("{DataVersion:3955,size:[500,500,500]," + stone + "blocks:[{pos:[0,0,0],state:0}]}")));
        bad.put("damaged", file("outside.nbt", nbt("{DataVersion:3955,size:[1,1,1]," + stone + "blocks:[{pos:[5,0,0],state:0}]}")));
        bad.put("no blocks", file("air.nbt", nbt("{DataVersion:3955,size:[1,1,1],palette:[{Name:\"minecraft:air\"}],blocks:[{pos:[0,0,0],state:0}]}")));
        LibraryStore store = tempStore();
        for (var e : bad.entrySet()) {
            try {
                store.importNbt(e.getValue(), DataFixers.getDataFixer());
                h.fail("accepted: " + e.getKey());
            } catch (java.io.IOException ex) {
                if (!ex.getMessage().contains(e.getKey())) h.fail("expected '" + e.getKey() + "', got: " + ex.getMessage());
            }
        }
        if (!store.list().isEmpty()) h.fail("a bad file left an item behind");
        h.succeed();
    }
}
