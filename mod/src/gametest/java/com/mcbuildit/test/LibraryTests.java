package com.mcbuildit.test;

import com.mcbuildit.BuildMode;
import com.mcbuildit.McBuildIt;
import com.mcbuildit.edit.Box;
import com.mcbuildit.edit.Clip;
import com.mcbuildit.edit.EditService;
import com.mcbuildit.library.LibraryStore;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.Registries;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.StairBlock;
import net.minecraft.world.level.block.entity.ChestBlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

@GameTestHolder(McBuildIt.MOD_ID)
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
        LibraryStore other = new LibraryStore(Files.createTempDirectory("mcbuildit-lib"));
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
        // Made by the website's own exportLibrary (src/library/backup.ts).
        Path zip = Files.createTempFile("web-backup", ".zip");
        try (InputStream in = LibraryTests.class.getResourceAsStream("/mcbuildit-test/web-backup.zip")) {
            Files.copy(in, zip, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
        LibraryStore store = new LibraryStore(Files.createTempDirectory("mcbuildit-lib"));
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
        LibraryStore store = new LibraryStore(Files.createTempDirectory("mcbuildit-lib"));
        try {
            store.importZip(notZip);
            h.fail("a text file was accepted");
        } catch (java.io.IOException e) {
            if (!e.getMessage().contains("MC Build It")) h.fail("unhelpful message: " + e.getMessage());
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
}
