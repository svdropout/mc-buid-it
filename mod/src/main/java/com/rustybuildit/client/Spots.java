package com.rustybuildit.client;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.rustybuildit.RustyBuildIt;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.world.level.storage.LevelResource;

/**
 * Saved spots for the Places tab, one file per world under ~/.rustybuildit/spots (single player:
 * the save's folder name; multiplayer: the server address).
 */
public final class Spots {
    public record Spot(String name, String dim, int x, int y, int z) {}

    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    static Path dir() {
        String d = System.getProperty("rustybuildit.spots");
        return d != null ? Path.of(d) : com.rustybuildit.OldName.folder().resolve("spots");
    }

    /** Which world we're in, as a file name. */
    static String worldKey() {
        Minecraft mc = Minecraft.getInstance();
        String key;
        if (mc.getSingleplayerServer() != null) {
            key = "sp-" + mc.getSingleplayerServer().getWorldPath(LevelResource.ROOT).toAbsolutePath().normalize().getFileName();
        } else if (mc.getCurrentServer() != null) {
            key = "mp-" + mc.getCurrentServer().ip;
        } else {
            key = "unknown";
        }
        return key.replaceAll("[^A-Za-z0-9._-]", "_");
    }

    static Path file() {
        return dir().resolve(worldKey() + ".json");
    }

    public static List<Spot> list() {
        List<Spot> out = new ArrayList<>();
        Path f = file();
        if (!Files.exists(f)) return out;
        try {
            JsonObject root = JsonParser.parseString(Files.readString(f, StandardCharsets.UTF_8)).getAsJsonObject();
            for (var e : root.getAsJsonArray("spots")) {
                JsonObject o = e.getAsJsonObject();
                out.add(new Spot(o.get("name").getAsString(), o.get("dim").getAsString(),
                        o.get("x").getAsInt(), o.get("y").getAsInt(), o.get("z").getAsInt()));
            }
        } catch (Exception ex) {
            RustyBuildIt.LOG.warn("Couldn't read saved spots {}: {}", f, ex.toString());
        }
        return out;
    }

    static void write(List<Spot> spots) throws java.io.IOException {
        JsonArray a = new JsonArray();
        for (Spot s : spots) {
            JsonObject o = new JsonObject();
            o.addProperty("name", s.name());
            o.addProperty("dim", s.dim());
            o.addProperty("x", s.x());
            o.addProperty("y", s.y());
            o.addProperty("z", s.z());
            a.add(o);
        }
        JsonObject root = new JsonObject();
        root.add("spots", a);
        Path f = file();
        Files.createDirectories(f.getParent());
        Path tmp = f.resolveSibling(f.getFileName() + ".tmp");
        Files.writeString(tmp, GSON.toJson(root), StandardCharsets.UTF_8);
        Files.move(tmp, f, java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
    }

    public static void add(Spot s) throws java.io.IOException {
        List<Spot> all = list();
        all.add(s);
        write(all);
    }

    public static void remove(Spot s) throws java.io.IOException {
        List<Spot> all = list();
        all.remove(s);
        write(all);
    }

    private Spots() {}
}
