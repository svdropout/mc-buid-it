package com.rustybuildit.test;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.rustybuildit.BuildMode;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.ai.ExistingBlocks;
import com.rustybuildit.edit.Box;
import com.rustybuildit.edit.Clip;
import com.rustybuildit.edit.EditService;
import com.rustybuildit.edit.Fills;
import com.rustybuildit.places.BlockKinds;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.tags.BlockTags;
import net.minecraft.util.Mth;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

/** What the website's tests check too: shared/blocks.json and shared/tests (build-tools.json, places.json). */
@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class SharedTests {
    private static String read(String name) throws IOException {
        try (var in = SharedTests.class.getResourceAsStream("/rustybuildit-test/shared/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static JsonArray cases(String kind) throws IOException {
        return JsonParser.parseString(read("build-tools.json")).getAsJsonObject().getAsJsonArray(kind);
    }

    private static int[] ints(com.google.gson.JsonElement e) {
        return e.getAsJsonArray().asList().stream().mapToInt(com.google.gson.JsonElement::getAsInt).toArray();
    }

    private static <T extends Comparable<T>> String value(BlockState s, Property<T> p) {
        return p.getName(s.getValue(p));
    }

    /**
     * shared/blocks.json, the website's list of the game's blocks: [name, default properties, flags],
     * where r = a fill of empty space replaces it and t = part of a tree. If the game's list is
     * different, the right file is written to run-gametest/blocks.json: copy it to shared/.
     */
    @GameTest(template = "empty")
    public static void sharedBlockList(GameTestHelper h) throws IOException {
        Map<String, String> rows = new TreeMap<>();
        for (Block b : BuiltInRegistries.BLOCK) {
            var key = BuiltInRegistries.BLOCK.getKey(b);
            BlockState def = b.defaultBlockState();
            if (!key.getNamespace().equals("minecraft") || def.isAir()) continue;
            for (BlockState s : b.getStateDefinition().getPossibleStates()) {
                if (s.canBeReplaced() != def.canBeReplaced()) h.fail(s + " differs from its default state");
            }
            Map<String, String> props = new TreeMap<>();
            for (Property<?> p : def.getProperties()) props.put(p.getName(), value(def, p));
            StringBuilder text = new StringBuilder();
            props.forEach((k, v) -> text.append(text.isEmpty() ? "" : ",").append(k).append('=').append(v));
            JsonArray row = new JsonArray();
            row.add(b.getName().getString());
            String flags = (def.canBeReplaced() ? "r" : "") + (def.is(BlockTags.LEAVES) || def.is(BlockTags.LOGS) ? "t" : "");
            if (!text.isEmpty() || !flags.isEmpty()) row.add(text.toString());
            if (!flags.isEmpty()) row.add(flags);
            rows.put(key.getPath(), row.toString());
        }
        StringBuilder out = new StringBuilder("{\n");
        rows.forEach((k, v) -> out.append(out.length() > 2 ? ",\n" : "").append('"').append(k).append("\":").append(v));
        out.append("\n}\n");
        if (!out.toString().equals(read("blocks.json"))) {
            Path f = Path.of("blocks.json").toAbsolutePath();
            Files.writeString(f, out);
            h.fail("shared/blocks.json is out of date: copy " + f + " there");
        }
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void sharedHills(GameTestHelper h) throws IOException {
        for (var e : cases("hills")) {
            JsonObject c = e.getAsJsonObject();
            int[] b = ints(c.get("box"));
            boolean known = !c.get("edge").isJsonNull();
            int[] got = Fills.hillSurface(Long.parseLong(c.get("seed").getAsString()), new Box(b[0], b[1], b[2], b[3], b[4], b[5]),
                    (x, z, fallback) -> known ? c.get("edge").getAsInt() : fallback);
            if (!Arrays.equals(got, ints(c.get("heights")))) h.fail("hills " + c.get("box") + " gave " + Arrays.toString(got));
        }
        h.succeed();
    }

    /** Where flying back to the selection takes you, and which blocks get outlined in what colour. */
    @GameTest(template = "empty")
    public static void sharedPlaces(GameTestHelper h) throws IOException {
        JsonObject all = JsonParser.parseString(read("places.json")).getAsJsonObject();
        for (var e : all.getAsJsonArray("flyBack")) {
            JsonObject c = e.getAsJsonObject();
            int[] b = ints(c.get("box")), at = ints(c.get("feet"));
            Box.View v = new Box(b[0], b[1], b[2], b[3], b[4], b[5]).viewFrom(Direction.byName(c.get("facing").getAsString()));
            // The file has yaw clockwise from north and pitch up; Minecraft's is from south, and down.
            double turn = Math.abs(Mth.wrapDegrees(v.yaw() + 180 - c.get("yaw").getAsDouble()));
            if (v.x() != at[0] || v.y() != at[1] || v.z() != at[2] || turn > 0.01 || Math.abs(-v.pitch() - c.get("pitch").getAsDouble()) > 0.01) {
                h.fail(c + " gave " + v);
            }
        }
        for (var e : all.getAsJsonArray("outline")) {
            JsonObject c = e.getAsJsonObject();
            String id = c.get("id").getAsString();
            int color = c.get("color").isJsonNull() ? -1 : Integer.parseInt(c.get("color").getAsString(), 16);
            if (BlockKinds.isOre(id) != c.get("ore").getAsBoolean() || BlockKinds.isLoot(id) != c.get("loot").getAsBoolean()
                    || BlockKinds.ownColor(id.substring(id.indexOf(':') + 1)) != color) h.fail(c + " is different here");
        }
        h.succeed();
    }

    /** Where turning and moving a selection puts it. */
    @GameTest(template = "empty_large")
    public static void sharedTransform(GameTestHelper h) throws IOException {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        BlockPos o = h.absolutePos(new BlockPos(4, 1, 4));
        for (var e : cases("transform")) {
            JsonObject c = e.getAsJsonObject();
            int[] s = ints(c.get("size")), m = ints(c.get("move")), to = ints(c.get("to"));
            CompoundTag t = new CompoundTag();
            t.put("sel", new Box(o.getX(), o.getY(), o.getZ(), s[0], s[1], s[2]).save());
            t.putInt("turns", c.get("turns").getAsInt());
            t.putInt("dx", m[0]);
            t.putInt("dy", m[1]);
            t.putInt("dz", m[2]);
            EditService.handle(p, "transform", t);
            if (!EditService.lastResult.ok()) h.fail(c + ": " + EditService.lastResult.message());
            Box got = Box.load(EditService.lastResult.info(), "sel");
            Box want = new Box(o.getX() + to[0], o.getY() + to[1], o.getZ() + to[2], to[3], to[4], to[5]);
            if (!got.equals(want)) h.fail(c + " went to " + got + ", not " + want);
        }
        h.succeed();
    }

    /** Fills of a one-block-wide column, listed from the bottom up. `above` is the block on top of it. */
    @GameTest(template = "empty_large")
    public static void sharedColumns(GameTestHelper h) throws IOException {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        BlockPos o = h.absolutePos(new BlockPos(5, 0, 5));
        for (var e : cases("columns")) {
            JsonObject c = e.getAsJsonObject();
            JsonArray before = c.getAsJsonArray("before"), after = c.getAsJsonArray("after");
            for (int y = 0; y <= before.size(); y++) {
                String b = y < before.size() ? before.get(y).getAsString() : c.get("above").getAsString();
                h.getLevel().setBlock(o.above(y), EditService.lookupBlock(h.getLevel(), b), Block.UPDATE_CLIENTS | Block.UPDATE_KNOWN_SHAPE);
            }
            CompoundTag t = new CompoundTag();
            t.put("sel", new Box(o.getX(), o.getY(), o.getZ(), 1, before.size(), 1).save());
            boolean land = c.has("land");
            if (land) {
                t.putString("ground", c.get("land").getAsString());
                t.putString("shape", "flat");
                t.putBoolean("onlyEmpty", c.get("replace").getAsString().equals("empty"));
            } else {
                t.putString("block", c.get("block").getAsString());
                t.putInt("mode", Arrays.asList("all", "empty", "solid").indexOf(c.get("replace").getAsString()));
            }
            EditService.handle(p, land ? "fill_land" : "fill_block", t);
            if (!EditService.lastResult.ok()) h.fail(c + ": " + EditService.lastResult.message());
            for (int y = 0; y < after.size(); y++) {
                String got = BuiltInRegistries.BLOCK.getKey(h.getLevel().getBlockState(o.above(y)).getBlock()).getPath();
                if (!got.equals(after.get(y).getAsString())) h.fail(c + ": layer " + y + " is " + got);
            }
        }
        h.succeed();
    }

    /** How the blocks already there are written out for AI. */
    @GameTest(template = "empty")
    public static void sharedExisting(GameTestHelper h) throws IOException {
        for (var e : cases("existing")) {
            JsonObject c = e.getAsJsonObject();
            int[] s = ints(c.get("size"));
            BlockState[] states = c.getAsJsonArray("blocks").asList().stream()
                    .map(b -> EditService.lookupBlock(h.getLevel(), b.getAsString())).toArray(BlockState[]::new);
            String got = ExistingBlocks.describe(new Clip(s[0], s[1], s[2], states, Map.of()));
            String want = c.get("text").isJsonNull() ? null : c.get("text").getAsString();
            if (!java.util.Objects.equals(got, want)) h.fail("existing blocks gave:\n" + got);
        }
        h.succeed();
    }

    private SharedTests() {}
}
