package com.rustybuildit.places;

import com.rustybuildit.OldName;
import com.rustybuildit.RustyBuildIt;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import net.minecraft.core.BlockPos;
import net.minecraft.core.GlobalPos;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.entity.SpawnerBlockEntity;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructurePiece;
import net.minecraft.world.level.levelgen.structure.StructureStart;
import net.minecraft.world.level.levelgen.structure.structures.StrongholdPieces;
import net.minecraft.world.level.saveddata.SavedData;
import net.minecraft.world.level.storage.DimensionDataStorage;
import net.neoforged.neoforge.event.level.ChunkEvent;
import net.neoforged.neoforge.event.tick.ServerTickEvent;

/**
 * The Places tab's server side. Structures and dungeon spawners are recorded as chunks load
 * (saved with the world in data/rustybuildit_places.dat), so the list grows as you explore. A
 * "places" request returns those plus the world spawn, the players, your bed and where you
 * last died.
 */
public final class Places {
    /** At most this many recorded places per world. */
    static final int MAX = 20000;

    /** Chunks loaded this tick, looked at on the next one (once they're fully loaded). */
    private static final ArrayDeque<Object[]> PENDING = new ArrayDeque<>();

    public static void onChunkLoad(ChunkEvent.Load e) {
        if (e.getLevel() instanceof ServerLevel level) {
            synchronized (PENDING) {
                PENDING.add(new Object[] {level, e.getChunk().getPos()});
            }
        }
    }

    public static void onServerTick(ServerTickEvent.Post e) {
        int budget = 400;
        while (budget-- > 0) {
            Object[] next;
            synchronized (PENDING) {
                next = PENDING.poll();
            }
            if (next == null) return;
            ServerLevel level = (ServerLevel) next[0];
            ChunkPos cp = (ChunkPos) next[1];
            LevelChunk chunk = level.getChunkSource().getChunkNow(cp.x, cp.z);
            if (chunk != null) record(level, chunk);
        }
    }

    /** Notes the structures that start in this chunk and the spawners in it. */
    public static void record(ServerLevel level, LevelChunk chunk) {
        Data data = data(level);
        String dim = level.dimension().location().toString();
        var structures = level.registryAccess().registryOrThrow(Registries.STRUCTURE);
        for (Map.Entry<Structure, StructureStart> en : chunk.getAllStarts().entrySet()) {
            StructureStart start = en.getValue();
            if (start == null || !start.isValid()) continue;
            ResourceLocation id = structures.getKey(en.getKey());
            if (id == null) continue;
            String type = id.toString();
            String cat = category(type);
            BoundingBox box = start.getBoundingBox();
            int x = box.getCenter().getX(), z = box.getCenter().getZ();
            int y = SURFACE.contains(cat) ? box.maxY() + 2 : box.getCenter().getY();
            String detail = null;
            for (StructurePiece piece : start.getPieces()) {
                if (piece instanceof StrongholdPieces.PortalRoom) {
                    BlockPos c = piece.getBoundingBox().getCenter();
                    x = c.getX(); y = c.getY(); z = c.getZ();
                    detail = "End portal room";
                }
            }
            data.put(dim + ":" + type + ":" + box.getCenter().getX() + "," + box.getCenter().getZ(),
                    entry(cat, pretty(type), detail, dim, x, y, z));
        }
        for (BlockEntity be : chunk.getBlockEntities().values()) {
            if (!(be instanceof SpawnerBlockEntity sp)) continue;
            String mob = spawnerMob(level.registryAccess(), sp);
            // Dungeons have zombie, skeleton or spider spawners (as on the website); cave spider
            // spawners belong to mineshafts, which are listed already.
            if (mob == null || !DUNGEON_MOBS.contains(mob)) continue;
            BlockPos p = be.getBlockPos();
            data.put(dim + ":spawner:" + p.getX() + "," + p.getY() + "," + p.getZ(),
                    entry("dungeon", "Dungeon", pretty(mob) + " spawner", dim, p.getX(), p.getY(), p.getZ()));
        }
    }

    private static final java.util.Set<String> DUNGEON_MOBS = java.util.Set.of("minecraft:zombie", "minecraft:skeleton", "minecraft:spider");

    private static String spawnerMob(HolderLookup.Provider reg, SpawnerBlockEntity sp) {
        CompoundTag t = sp.saveWithoutMetadata(reg);
        String id = t.getCompound("SpawnData").getCompound("entity").getString("id");
        return id.isEmpty() ? null : id;
    }

    /** Everything for the Places tab, as a list of {cat, title, detail?, dim, x, y, z}. */
    public static ListTag gather(ServerPlayer p) {
        ListTag out = new ListTag();
        var server = p.server;
        BlockPos spawn = server.overworld().getSharedSpawnPos();
        out.add(entry("spawn", "World spawn", null, Level.OVERWORLD.location().toString(), spawn.getX(), spawn.getY(), spawn.getZ()));
        for (ServerPlayer o : server.getPlayerList().getPlayers()) {
            BlockPos b = o.blockPosition();
            out.add(entry("player", o.getGameProfile().getName(), o == p ? "You" : "Online",
                    o.level().dimension().location().toString(), b.getX(), b.getY(), b.getZ()));
        }
        BlockPos bed = p.getRespawnPosition();
        if (bed != null) {
            ServerLevel bl = server.getLevel(p.getRespawnDimension());
            String what = bl != null && bl.isLoaded(bed) ? bl.getBlockState(bed).getBlock().getName().getString() : "Respawn point";
            out.add(entry("bed", "Your bed", what, p.getRespawnDimension().location().toString(), bed.getX(), bed.getY() + 1, bed.getZ()));
        }
        Optional<GlobalPos> death = p.getLastDeathLocation();
        death.ifPresent(d -> out.add(entry("death", "Where you last died", null, d.dimension().location().toString(),
                d.pos().getX(), d.pos().getY(), d.pos().getZ())));
        Data data = data(server.overworld());
        synchronized (data) {
            for (CompoundTag t : data.found.values()) out.add(t.copy());
        }
        return out;
    }

    /** Flies a player to a place (any dimension). */
    public static String teleport(ServerPlayer p, String dim, double x, double y, double z) {
        return teleport(p, dim, x, y, z, p.getYRot(), p.getXRot());
    }

    /** Teleports to the middle of block (x, z), looking the way `yaw` / `pitch` say. */
    public static String teleport(ServerPlayer p, String dim, double x, double y, double z, float yaw, float pitch) {
        ResourceKey<Level> key = ResourceKey.create(Registries.DIMENSION, ResourceLocation.parse(dim));
        ServerLevel level = p.server.getLevel(key);
        if (level == null) return null;
        p.teleportTo(level, x + 0.5, y, z + 0.5, yaw, pitch);
        return level.dimension().location().toString();
    }

    static CompoundTag entry(String cat, String title, String detail, String dim, int x, int y, int z) {
        CompoundTag t = new CompoundTag();
        t.putString("cat", cat);
        t.putString("title", title);
        if (detail != null) t.putString("detail", detail);
        t.putString("dim", dim);
        t.putInt("x", x);
        t.putInt("y", y);
        t.putInt("z", z);
        return t;
    }

    /** Categories you'd fly to from above (stand on top) rather than into. */
    private static final java.util.Set<String> SURFACE = java.util.Set.of("village", "temple", "outpost", "mansion", "ruined_portal", "ocean", "other");

    /** The website's landmark categories. */
    static String category(String type) {
        String t = type.replaceFirst("^minecraft:", "");
        if (t.equals("fortress")) return "fortress";
        if (t.equals("stronghold")) return "stronghold";
        if (t.equals("monument")) return "monument";
        if (t.equals("ancient_city")) return "ancient_city";
        if (t.startsWith("village")) return "village";
        if (t.equals("trial_chambers")) return "trial_chambers";
        if (t.equals("mansion")) return "mansion";
        if (t.matches(".*(pyramid|igloo|swamp_hut).*")) return "temple";
        if (t.equals("pillager_outpost")) return "outpost";
        if (t.startsWith("bastion")) return "bastion";
        if (t.equals("end_city")) return "end_city";
        if (t.startsWith("ruined_portal")) return "ruined_portal";
        if (t.matches(".*(shipwreck|ocean_ruin|buried_treasure|trail_ruins).*")) return "ocean";
        if (t.startsWith("mineshaft")) return "mineshaft";
        return "other";
    }

    static String pretty(String type) {
        String t = type.replaceFirst("^minecraft:", "").replace('_', ' ');
        int colon = t.indexOf(':');
        if (colon >= 0) t = t.substring(colon + 1);
        return t.isEmpty() ? t : Character.toUpperCase(t.charAt(0)) + t.substring(1);
    }

    // ---- saved with the world ----

    static Data data(ServerLevel any) {
        return data(any.getServer().overworld().getDataStorage(), RustyBuildIt.MOD_ID + "_places", OldName.MOD_ID + "_places");
    }

    /** The places saved as `name`. The first time, that's a copy of what was found under the mod's old name. */
    private static Data data(DimensionDataStorage storage, String name, String oldName) {
        SavedData.Factory<Data> f = new SavedData.Factory<>(Data::new, Data::load);
        Data d = storage.get(f, name);
        if (d != null) return d;
        d = new Data();
        Data old = storage.get(f, oldName);
        if (old != null && !old.found.isEmpty()) {
            d.found.putAll(old.found);
            d.setDirty();
        }
        storage.set(name, d);
        return d;
    }

    /** For tests: saves a place under an old name and looks for it under a new one. */
    public static boolean carriesOverOldData(ServerLevel level) {
        DimensionDataStorage storage = level.getServer().overworld().getDataStorage();
        Data old = new Data();
        CompoundTag t = new CompoundTag();
        t.putString("type", "test");
        old.found.put("a", t);
        storage.set("oldname_test_places", old);
        Data d = data(storage, "newname_test_places", "oldname_test_places");
        boolean ok = d != old && d.isDirty() && t.equals(d.found.get("a")) && data(storage, "newname_test_places", "oldname_test_places") == d;
        d.setDirty(false); // never written to the test world, so the next run starts the same
        return ok;
    }

    public static final class Data extends SavedData {
        final Map<String, CompoundTag> found = new LinkedHashMap<>();

        synchronized void put(String key, CompoundTag t) {
            CompoundTag old = found.get(key);
            if (t.equals(old)) return;
            if (old == null && found.size() >= MAX) return;
            found.put(key, t);
            setDirty();
        }

        static Data load(CompoundTag tag, HolderLookup.Provider reg) {
            Data d = new Data();
            ListTag list = tag.getList("found", Tag.TAG_COMPOUND);
            for (int i = 0; i < list.size(); i++) {
                CompoundTag t = list.getCompound(i);
                d.found.put(t.getString("key"), t.getCompound("place"));
            }
            return d;
        }

        @Override
        public synchronized CompoundTag save(CompoundTag tag, HolderLookup.Provider reg) {
            ListTag list = new ListTag();
            for (Map.Entry<String, CompoundTag> e : found.entrySet()) {
                CompoundTag t = new CompoundTag();
                t.putString("key", e.getKey());
                t.put("place", e.getValue());
                list.add(t);
            }
            tag.put("found", list);
            return tag;
        }
    }

    private Places() {}
}
