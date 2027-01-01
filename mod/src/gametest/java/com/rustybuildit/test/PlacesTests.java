package com.rustybuildit.test;

import com.rustybuildit.BuildMode;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.edit.EditService;
import com.rustybuildit.places.Places;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.entity.SpawnerBlockEntity;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class PlacesTests {

    private static ListTag places(GameTestHelper h, ServerPlayer p) {
        EditService.handle(p, "places", new CompoundTag());
        if (!EditService.lastResult.ok()) h.fail("places: " + EditService.lastResult.message());
        return EditService.lastResult.info().getList("places", Tag.TAG_COMPOUND);
    }

    private static CompoundTag find(ListTag l, String cat, String title) {
        for (int i = 0; i < l.size(); i++) {
            CompoundTag t = l.getCompound(i);
            if (t.getString("cat").equals(cat) && (title == null || t.getString("title").equals(title))) return t;
        }
        return null;
    }

    /** Spawn and players are always listed; a dungeon spawner is recorded when its chunk is looked at. */
    @GameTest(template = "empty")
    public static void listsSpawnPlayersAndDungeons(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        ListTag l = places(h, p);
        if (find(l, "spawn", "World spawn") == null) h.fail("no world spawn in " + l);
        boolean me = false;
        for (int i = 0; i < l.size(); i++) {
            CompoundTag t = l.getCompound(i);
            if (t.getString("cat").equals("player") && t.getString("detail").equals("You")
                    && t.getInt("x") == p.blockPosition().getX() && t.getInt("z") == p.blockPosition().getZ()) me = true;
        }
        if (!me) h.fail("no 'You' player in " + l);

        BlockPos rel = new BlockPos(1, 1, 1);
        h.setBlock(rel, Blocks.SPAWNER);
        if (!(h.getBlockEntity(rel) instanceof SpawnerBlockEntity sp)) {
            h.fail("no spawner block entity");
            return;
        }
        sp.setEntityId(EntityType.ZOMBIE, h.getLevel().random);
        BlockPos abs = h.absolutePos(rel);
        Places.record(h.getLevel(), h.getLevel().getChunkAt(abs));
        CompoundTag d = null;
        ListTag after = places(h, p);
        for (int i = 0; i < after.size(); i++) {
            CompoundTag t = after.getCompound(i);
            if (t.getString("cat").equals("dungeon") && t.getInt("x") == abs.getX() && t.getInt("y") == abs.getY() && t.getInt("z") == abs.getZ()) d = t;
        }
        if (d == null) h.fail("the spawner wasn't recorded");
        else if (!d.getString("detail").equals("Zombie spawner")) h.fail("detail " + d.getString("detail"));
        h.succeed();
    }

    /** Fly there moves you; it needs Build mode like everything else. */
    @GameTest(template = "empty")
    public static void teleports(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        CompoundTag t = new CompoundTag();
        BlockPos target = h.absolutePos(new BlockPos(2, 3, 2)).offset(40, 0, -30);
        t.putString("dim", "minecraft:overworld");
        t.putInt("x", target.getX());
        t.putInt("y", target.getY());
        t.putInt("z", target.getZ());
        t.putString("title", "Test spot");
        EditService.handle(p, "teleport", t);
        if (EditService.lastResult.ok()) h.fail("teleport outside Build mode should be refused");
        BuildMode.enter(p);
        EditService.handle(p, "teleport", t);
        if (!EditService.lastResult.ok()) h.fail("teleport: " + EditService.lastResult.message());
        if (!p.blockPosition().equals(target)) h.fail("at " + p.blockPosition() + ", wanted " + target);
        if (!EditService.lastResult.message().equals("Flew to Test spot.")) h.fail("message " + EditService.lastResult.message());
        // With yaw / pitch (fly back to the selection): you land facing that way.
        t.putFloat("yaw", 90f);
        t.putFloat("pitch", 20f);
        EditService.handle(p, "teleport", t);
        if (!EditService.lastResult.ok()) h.fail("teleport with yaw: " + EditService.lastResult.message());
        if (Math.abs(net.minecraft.util.Mth.wrapDegrees(p.getYRot() - 90f)) > 0.01f || Math.abs(p.getXRot() - 20f) > 0.01f) {
            h.fail("facing yaw " + p.getYRot() + " pitch " + p.getXRot() + ", wanted 90 / 20");
        }
        t.putString("dim", "minecraft:nowhere");
        EditService.handle(p, "teleport", t);
        if (EditService.lastResult.ok()) h.fail("an unknown dimension should be refused");
        h.succeed();
    }
}
