package com.mcbuildit.test;

import com.mcbuildit.BuildMode;
import com.mcbuildit.McBuildIt;
import com.mcbuildit.edit.Box;
import com.mcbuildit.edit.EditService;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.StairBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

@GameTestHolder(McBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class EditTests {

    private static ServerPlayer builder(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        return p;
    }

    private static Box box(GameTestHelper h, int x, int y, int z, int sx, int sy, int sz) {
        BlockPos a = h.absolutePos(new BlockPos(x, y, z));
        return new Box(a.getX(), a.getY(), a.getZ(), sx, sy, sz);
    }

    private static void op(GameTestHelper h, ServerPlayer p, String op, Box sel, CompoundTag args) {
        if (sel != null) args.put("sel", sel.save());
        EditService.handle(p, op, args);
        if (!EditService.lastResult.ok()) h.fail(op + " failed: " + EditService.lastResult.message());
    }

    private static void expect(GameTestHelper h, int x, int y, int z, BlockState s, String step) {
        BlockState got = h.getBlockState(new BlockPos(x, y, z));
        if (got != s) h.fail(step + ": at " + x + "," + y + "," + z + " expected " + s + " got " + got);
    }

    @GameTest(template = "empty")
    public static void fillUndoRedo(GameTestHelper h) {
        ServerPlayer p = builder(h);
        Box sel = box(h, 0, 0, 0, 3, 3, 3);
        CompoundTag t = new CompoundTag();
        t.putString("block", "stone");
        t.putInt("mode", 0);
        op(h, p, "fill_block", sel, t);
        expect(h, 1, 1, 1, Blocks.STONE.defaultBlockState(), "fill");
        op(h, p, "undo", null, new CompoundTag());
        expect(h, 1, 1, 1, Blocks.AIR.defaultBlockState(), "undo");
        op(h, p, "redo", null, new CompoundTag());
        expect(h, 2, 2, 2, Blocks.STONE.defaultBlockState(), "redo");
        op(h, p, "clear", sel, new CompoundTag());
        expect(h, 0, 0, 0, Blocks.AIR.defaultBlockState(), "clear");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void copyPasteRotated(GameTestHelper h) {
        ServerPlayer p = builder(h);
        BlockState north = Blocks.OAK_STAIRS.defaultBlockState().setValue(StairBlock.FACING, Direction.NORTH);
        h.setBlock(new BlockPos(0, 0, 0), north);
        h.setBlock(new BlockPos(1, 0, 0), Blocks.GOLD_BLOCK);
        op(h, p, "copy", box(h, 0, 0, 0, 2, 1, 1), new CompoundTag());
        // Paste turned 90° clockwise at (0,0,1): the 2×1 row becomes 1×2 going south, stairs face east.
        CompoundTag t = new CompoundTag();
        t.putInt("turns", 1);
        t.putBoolean("skipAir", true);
        op(h, p, "paste", box(h, 0, 0, 1, 1, 1, 1), t);
        expect(h, 0, 0, 1, north.setValue(StairBlock.FACING, Direction.EAST), "rotated stairs");
        expect(h, 0, 0, 2, Blocks.GOLD_BLOCK.defaultBlockState(), "rotated gold");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void transformMoveAndFlip(GameTestHelper h) {
        ServerPlayer p = builder(h);
        h.setBlock(new BlockPos(0, 0, 0), Blocks.STONE);
        h.setBlock(new BlockPos(1, 0, 0), Blocks.GOLD_BLOCK);
        Box sel = box(h, 0, 0, 0, 2, 1, 1);
        CompoundTag t = new CompoundTag();
        t.putInt("dz", 2);
        t.putBoolean("flipX", true);
        op(h, p, "transform", sel, t);
        expect(h, 0, 0, 0, Blocks.AIR.defaultBlockState(), "source cleared");
        expect(h, 0, 0, 2, Blocks.GOLD_BLOCK.defaultBlockState(), "flipped gold");
        expect(h, 1, 0, 2, Blocks.STONE.defaultBlockState(), "flipped stone");
        if (!EditService.lastResult.info().contains("sel")) h.fail("selection should follow");
        op(h, p, "undo", null, new CompoundTag());
        expect(h, 0, 0, 0, Blocks.STONE.defaultBlockState(), "undo transform");
        expect(h, 0, 0, 2, Blocks.AIR.defaultBlockState(), "undo transform dest");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void landFill(GameTestHelper h) {
        ServerPlayer p = builder(h);
        CompoundTag t = new CompoundTag();
        t.putBoolean("onlyEmpty", true);
        t.putBoolean("match", false);
        // The test area is 3 blocks tall: grass on top, then dirt.
        op(h, p, "fill_land", box(h, 1, 0, 1, 2, 3, 2), t);
        expect(h, 1, 2, 1, Blocks.GRASS_BLOCK.defaultBlockState(), "grass on top");
        expect(h, 2, 1, 2, Blocks.DIRT.defaultBlockState(), "dirt below");
        expect(h, 1, 0, 1, Blocks.DIRT.defaultBlockState(), "dirt");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void refusedOutsideBuildMode(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        CompoundTag t = new CompoundTag();
        t.put("sel", box(h, 0, 0, 0, 1, 1, 1).save());
        EditService.handle(p, "clear", t);
        if (EditService.lastResult.ok()) h.fail("edits must need Build mode");
        h.succeed();
    }
}
