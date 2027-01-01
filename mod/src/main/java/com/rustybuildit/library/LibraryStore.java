package com.rustybuildit.library;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.edit.Clip;
import com.mojang.datafixers.DataFixer;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.HolderLookup;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.Tag;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Saved builds, kept in ~/.rustybuildit/library so every Minecraft instance shares them. The folder
 * uses the website's backup layout, so a backup zip is just this folder zipped:
 *
 * <pre>
 *   library.json                 { format, version, items: [meta...] }  (the zip's manifest.json)
 *   items/&lt;id&gt;/palette.json     block states, e.g. "minecraft:oak_stairs[facing=east,...]"
 *   items/&lt;id&gt;/positions.bin    Int32 little-endian [x, y, z, ...] from the item's corner
 *   items/&lt;id&gt;/blocks.bin       Uint16 little-endian palette index per position
 *   items/&lt;id&gt;/plan.json        the AI plan, for items made by AI (kept as is)
 *   items/&lt;id&gt;/blockentities.nbt  chest contents, sign text... (mod only; the website ignores it)
 * </pre>
 *
 * Item metadata is kept as the website writes it (unknown fields included), so items round-trip
 * between the mod and the website.
 */
public final class LibraryStore {
    public static final String FORMAT = "rusty-build-it-library";
    public static final int VERSION = 1;
    /** Largest item side the website accepts. */
    public static final int MAX_SIDE = 1024;
    private static final Pattern ID = Pattern.compile("^[\\w-]{1,64}$");
    private static final Pattern STATE = Pattern.compile(
            "^[a-z0-9_.-]+:[a-z0-9_/.-]+(\\[[a-z0-9_]+=[a-z0-9_]+(,[a-z0-9_]+=[a-z0-9_]+)*\\])?$");
    private static final long MAX_ZIP_ENTRY = 256L * 1024 * 1024;
    private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();

    private static LibraryStore instance;

    /** The shared library (~/.rustybuildit/library; -Drustybuildit.library=&lt;dir&gt; for tests). */
    public static synchronized LibraryStore get() {
        if (instance == null) {
            String dir = System.getProperty("rustybuildit.library");
            Path home = Path.of(System.getProperty("user.home"));
            instance = dir != null ? new LibraryStore(Path.of(dir))
                    : new LibraryStore(com.rustybuildit.OldName.folder().resolve("library"), defaultExportsDir(home));
        }
        return instance;
    }

    private final Path dir;
    private final Path exports;

    /** A library whose exports go in an "exports" folder next to it (tests). */
    public LibraryStore(Path dir) {
        this(dir, dir.resolveSibling("exports"));
    }

    public LibraryStore(Path dir, Path exports) {
        this.dir = dir;
        this.exports = exports;
    }

    /** The user's Documents folder, where they can see the files; their home folder if there isn't one. */
    public static Path defaultExportsDir(Path home) {
        Path documents = home.resolve("Documents");
        return Files.isDirectory(documents) ? documents : home;
    }

    public Path dir() {
        return dir;
    }

    public Path exportsDir() {
        return exports;
    }

    // ---- items ----

    /** A library item's metadata (the website's LibraryMeta). */
    public record Item(String id, String name, int sx, int sy, int sz, int count, boolean plan, long created, JsonObject raw) {
        static Item of(JsonObject o) {
            return new Item(o.get("id").getAsString(), str(o, "name", "Unnamed"), num(o, "sx"), num(o, "sy"), num(o, "sz"),
                    num(o, "count"), o.has("plan") && o.get("plan").isJsonPrimitive() && o.get("plan").getAsBoolean(),
                    o.has("created") ? o.get("created").getAsLong() : 0, o);
        }
    }

    /** Newest first. */
    public synchronized List<Item> list() {
        List<Item> out = new ArrayList<>();
        for (JsonObject o : readIndex().values()) out.add(Item.of(o));
        out.sort((a, b) -> Long.compare(b.created(), a.created()));
        return out;
    }

    public synchronized Item find(String id) {
        JsonObject o = readIndex().get(id);
        return o == null ? null : Item.of(o);
    }

    /** Saves a clip (already cropped) as a new item; returns it. */
    public synchronized Item save(String name, Clip clip, JsonObject source) throws IOException {
        return save(name, clip, source, null);
    }

    /**
     * Saves a clip as a new item, with the AI plan that made it (the website's SavedPlan: the
     * request, the design and the area it was made for) when `plan` isn't null.
     */
    public synchronized Item save(String name, Clip clip, JsonObject source, JsonObject plan) throws IOException {
        return save(UUID.randomUUID().toString(), name, clip, source, plan);
    }

    private Item save(String id, String name, Clip clip, JsonObject source, JsonObject plan) throws IOException {
        long now = System.currentTimeMillis();
        JsonObject m = new JsonObject();
        m.addProperty("id", id);
        m.addProperty("name", cleanName(name, "Build " + (readIndex().size() + 1)));
        m.addProperty("created", now);
        m.addProperty("modified", now);
        m.addProperty("sx", clip.sx);
        m.addProperty("sy", clip.sy);
        m.addProperty("sz", clip.sz);
        m.addProperty("count", clip.count());
        JsonObject anchor = new JsonObject(); // the website's default: middle of the bottom layer
        anchor.addProperty("x", clip.sx / 2);
        anchor.addProperty("y", 0);
        anchor.addProperty("z", clip.sz / 2);
        m.add("anchor", anchor);
        m.addProperty("thumb", ""); // the website draws one when it imports the item
        if (source != null) m.add("source", source);
        m.addProperty("blocksAt", now);
        writeBlocks(itemDir(id), clip);
        if (plan != null) {
            Files.writeString(itemDir(id).resolve("plan.json"), GSON.toJson(plan));
            m.addProperty("plan", true);
        }
        Map<String, JsonObject> index = readIndex();
        index.put(id, m);
        writeIndex(index);
        return Item.of(m);
    }

    public synchronized void rename(String id, String name) throws IOException {
        Map<String, JsonObject> index = readIndex();
        JsonObject m = index.get(id);
        if (m == null) throw new IOException("That item isn't in the library any more.");
        m.addProperty("name", cleanName(name, str(m, "name", "Unnamed")));
        m.addProperty("modified", System.currentTimeMillis());
        writeIndex(index);
    }

    public synchronized void delete(String id) throws IOException {
        Map<String, JsonObject> index = readIndex();
        if (index.remove(id) == null) return;
        writeIndex(index);
        deleteTree(itemDir(id));
    }

    /**
     * Reads an item's blocks. Block states this game doesn't know (another version's or a
     * removed mod's) become air; `unknown` collects their names.
     */
    public synchronized Clip load(String id, HolderLookup<Block> blocks, List<String> unknown) throws IOException {
        JsonObject m = readIndex().get(id);
        if (m == null) throw new IOException("That item isn't in the library any more.");
        Path d = itemDir(id);
        String[] palette = GSON.fromJson(Files.readString(d.resolve("palette.json")), String[].class);
        int[] pos = ints(Files.readAllBytes(d.resolve("positions.bin")));
        int[] idx = shorts(Files.readAllBytes(d.resolve("blocks.bin")));
        int sx = num(m, "sx"), sy = num(m, "sy"), sz = num(m, "sz");
        // Positions the item doesn't list are gaps (null): placing leaves those blocks as they are.
        BlockState[] states = new BlockState[sx * sy * sz];
        BlockState[] parsed = new BlockState[palette.length];
        for (int i = 0; i < palette.length; i++) {
            try {
                parsed[i] = BlockStateParser.parseForBlock(blocks, palette[i], false).blockState();
            } catch (Exception e) {
                parsed[i] = Blocks.AIR.defaultBlockState();
                if (unknown != null) unknown.add(palette[i]);
            }
        }
        for (int i = 0; i < idx.length; i++) {
            int x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
            if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz || idx[i] >= palette.length) {
                throw new IOException("The item's block data is damaged.");
            }
            states[(y * sz + z) * sx + x] = parsed[idx[i]];
        }
        Map<Integer, CompoundTag> bes = new HashMap<>();
        Path ben = d.resolve("blockentities.nbt");
        if (Files.exists(ben)) {
            CompoundTag root = NbtIo.readCompressed(ben, NbtAccounter.create(64L * 1024 * 1024));
            for (Tag t : root.getList("list", Tag.TAG_COMPOUND)) {
                CompoundTag e = (CompoundTag) t;
                int[] p = e.getIntArray("pos");
                if (p.length == 3 && p[0] >= 0 && p[1] >= 0 && p[2] >= 0 && p[0] < sx && p[1] < sy && p[2] < sz) {
                    bes.put((p[1] * sz + p[2]) * sx + p[0], e.getCompound("tag"));
                }
            }
        }
        return new Clip(sx, sy, sz, states, bes);
    }

    private void writeBlocks(Path d, Clip c) throws IOException {
        Files.createDirectories(d);
        Map<BlockState, Integer> lookup = new LinkedHashMap<>();
        int n = c.sx * c.sy * c.sz;
        ByteBuffer pos = ByteBuffer.allocate(n * 12).order(ByteOrder.LITTLE_ENDIAN);
        ByteBuffer blk = ByteBuffer.allocate(n * 2).order(ByteOrder.LITTLE_ENDIAN);
        ListTag bes = new ListTag();
        int i = 0;
        for (int y = 0; y < c.sy; y++) for (int z = 0; z < c.sz; z++) for (int x = 0; x < c.sx; x++, i++) {
            BlockState s = c.state(i);
            if (s == null) continue; // a gap: not stored
            Integer p = lookup.get(s);
            if (p == null) {
                p = lookup.size();
                lookup.put(s, p);
            }
            pos.putInt(x).putInt(y).putInt(z);
            blk.putShort((short) (int) p);
            CompoundTag t = c.blockEntities().get(i);
            if (t != null) {
                CompoundTag e = new CompoundTag();
                e.putIntArray("pos", new int[] {x, y, z});
                e.put("tag", t);
                bes.add(e);
            }
        }
        if (lookup.size() > 65535) throw new IOException("Too many different blocks to save.");
        JsonArray palette = new JsonArray();
        for (BlockState s : lookup.keySet()) palette.add(BlockStateParser.serialize(s));
        Files.writeString(d.resolve("palette.json"), GSON.toJson(palette));
        Files.write(d.resolve("positions.bin"), java.util.Arrays.copyOf(pos.array(), pos.position()));
        Files.write(d.resolve("blocks.bin"), java.util.Arrays.copyOf(blk.array(), blk.position()));
        if (!bes.isEmpty()) {
            CompoundTag root = new CompoundTag();
            root.put("list", bes);
            NbtIo.writeCompressed(root, d.resolve("blockentities.nbt"));
        }
    }

    // ---- backups (website-compatible zips) ----

    /** Writes a backup zip of the given items (all if null) to the exports folder; returns it. */
    public synchronized Path export(List<String> ids, String label) throws IOException {
        Map<String, JsonObject> index = readIndex();
        List<JsonObject> items = new ArrayList<>();
        for (JsonObject m : index.values()) if (ids == null || ids.contains(m.get("id").getAsString())) items.add(m);
        if (items.isEmpty()) throw new IOException("There's nothing in the library to export.");
        Files.createDirectories(exportsDir());
        String safe = safeName(label, "-");
        Path out = exportsDir().resolve("rusty-build-it-" + safe + "-" + LocalDate.now() + ".zip");
        for (int n = 2; Files.exists(out); n++) {
            out = exportsDir().resolve("rusty-build-it-" + safe + "-" + LocalDate.now() + "-" + n + ".zip");
        }
        Path tmp = out.resolveSibling(out.getFileName() + ".part");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(tmp))) {
            JsonArray metas = new JsonArray();
            for (JsonObject m : items) {
                String id = m.get("id").getAsString();
                JsonObject copy = m.deepCopy();
                copy.remove("syncedTo");
                metas.add(copy);
                Path d = itemDir(id);
                for (String f : new String[] {"palette.json", "positions.bin", "blocks.bin", "plan.json", "blockentities.nbt"}) {
                    Path src = d.resolve(f);
                    if (!Files.exists(src)) continue;
                    zip.putNextEntry(new ZipEntry("items/" + id + "/" + f));
                    Files.copy(src, zip);
                    zip.closeEntry();
                }
            }
            JsonObject manifest = new JsonObject();
            manifest.addProperty("format", FORMAT);
            manifest.addProperty("version", VERSION);
            manifest.addProperty("exported", Instant.now().toString());
            manifest.add("items", metas);
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write(GSON.toJson(manifest).getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        Files.move(tmp, out, StandardCopyOption.REPLACE_EXISTING);
        return out;
    }

    // ---- Minecraft structure files (.nbt) ----

    public record NbtExport(Path file, List<String> unknown) {}

    /**
     * Writes one item as a structure file to the exports folder. Its name works as a structure
     * name in the game (lowercase letters, digits and _). `unknown` lists blocks this game
     * doesn't have, which are air in the file.
     */
    public synchronized NbtExport exportNbt(String id, HolderLookup<Block> blocks) throws IOException {
        Item it = find(id);
        if (it == null) throw new IOException("That item isn't in the library any more.");
        List<String> unknown = new ArrayList<>();
        Clip clip = load(id, blocks, unknown);
        Files.createDirectories(exportsDir());
        String safe = safeName(it.name(), "_");
        Path out = exportsDir().resolve(safe + ".nbt");
        for (int n = 2; Files.exists(out); n++) out = exportsDir().resolve(safe + "_" + n + ".nbt");
        Path tmp = out.resolveSibling(out.getFileName() + ".part");
        StructureFile.write(clip, tmp);
        Files.move(tmp, out, StandardCopyOption.REPLACE_EXISTING);
        return new NbtExport(out, unknown);
    }

    /** `item` is null when this same file is already in the library. */
    public record NbtImport(Item item, List<String> unknown, int entities) {}

    /** Adds a structure file as an item named after the file. The same file twice is added once. */
    public synchronized NbtImport importNbt(Path file, DataFixer fixer) throws IOException {
        StructureFile.Loaded l = StructureFile.read(file, fixer);
        String id = "nbt-" + UUID.nameUUIDFromBytes(Files.readAllBytes(file));
        if (find(id) != null) return new NbtImport(null, l.unknown(), l.entities());
        String name = file.getFileName().toString().replaceAll("(?i)\\.nbt$", "").replace('_', ' ').trim();
        return new NbtImport(save(id, name.isEmpty() ? "Imported build" : name, l.clip(), null, null), l.unknown(), l.entities());
    }

    private static String safeName(String label, String sep) {
        String safe = label.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", sep);
        if (safe.length() > 40) safe = safe.substring(0, 40);
        safe = safe.replaceAll("^" + sep + "|" + sep + "$", "");
        return safe.isEmpty() ? "item" : safe;
    }

    public record ImportResult(int added, int skipped, List<String> damaged) {}

    /**
     * Adds the items of a backup zip (from the website or the mod). Items already in the
     * library (same id) are skipped; damaged ones are reported and skipped.
     */
    public synchronized ImportResult importZip(Path zipFile) throws IOException {
        Map<String, byte[]> files = new HashMap<>();
        try (ZipInputStream zin = new ZipInputStream(Files.newInputStream(zipFile))) {
            ZipEntry e;
            long total = 0;
            while ((e = zin.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                byte[] data = readLimited(zin, MAX_ZIP_ENTRY);
                total += data.length;
                if (total > 1024L * 1024 * 1024) throw new IOException("That zip is too big.");
                files.put(e.getName(), data);
            }
        } catch (java.util.zip.ZipException e) {
            throw new IOException("That file isn't a zip. Choose a Rusty Build It library backup.");
        }
        byte[] raw = files.get("manifest.json");
        if (raw == null) throw new IOException("That zip isn't a Rusty Build It library backup (it has no manifest.json).");
        JsonObject manifest;
        try {
            manifest = JsonParser.parseString(new String(raw, StandardCharsets.UTF_8)).getAsJsonObject();
        } catch (Exception e) {
            throw new IOException("The backup's manifest is damaged.");
        }
        String format = str(manifest, "format", "");
        if (!(FORMAT.equals(format) || com.rustybuildit.OldName.BACKUP_FORMAT.equals(format)) || !manifest.has("items") || !manifest.get("items").isJsonArray()) {
            throw new IOException("That zip isn't a Rusty Build It library backup.");
        }
        if (manifest.has("version") && manifest.get("version").getAsInt() > VERSION) {
            throw new IOException("That backup was made by a newer version of Rusty Build It.");
        }
        Map<String, JsonObject> index = readIndex();
        int added = 0, skipped = 0;
        List<String> damaged = new ArrayList<>();
        for (JsonElement el : manifest.getAsJsonArray("items")) {
            String name = el.isJsonObject() ? str(el.getAsJsonObject(), "name", "Unnamed item") : "Unnamed item";
            try {
                JsonObject m = cleanMeta(el.getAsJsonObject());
                String id = m.get("id").getAsString();
                if (index.containsKey(id)) {
                    skipped++;
                    continue;
                }
                String pre = "items/" + id + "/";
                byte[] pal = files.get(pre + "palette.json"), pos = files.get(pre + "positions.bin"), blk = files.get(pre + "blocks.bin");
                if (pal == null || pos == null || blk == null) throw new IOException("missing block data");
                checkBlocks(m, pal, pos, blk);
                Path d = itemDir(id);
                Files.createDirectories(d);
                Files.write(d.resolve("palette.json"), pal);
                Files.write(d.resolve("positions.bin"), pos);
                Files.write(d.resolve("blocks.bin"), blk);
                byte[] plan = files.get(pre + "plan.json");
                m.remove("plan");
                if (plan != null && isJsonObject(plan)) {
                    Files.write(d.resolve("plan.json"), plan);
                    m.addProperty("plan", true);
                }
                byte[] ben = files.get(pre + "blockentities.nbt");
                if (ben != null && isNbt(ben)) Files.write(d.resolve("blockentities.nbt"), ben);
                index.put(id, m);
                added++;
            } catch (Exception e) {
                RustyBuildIt.LOG.warn("Skipping library item \"{}\": {}", name, e.getMessage());
                damaged.add(name);
            }
        }
        writeIndex(index);
        return new ImportResult(added, skipped, damaged);
    }

    /** Keeps only safe values from outside metadata (like the website's cleanMeta). */
    static JsonObject cleanMeta(JsonObject in) throws IOException {
        String id = str(in, "id", "");
        if (!ID.matcher(id).matches()) throw new IOException("bad id");
        int sx = num(in, "sx"), sy = num(in, "sy"), sz = num(in, "sz");
        if (sx < 1 || sy < 1 || sz < 1 || sx > MAX_SIDE || sy > MAX_SIDE || sz > MAX_SIDE) throw new IOException("bad size");
        JsonObject m = in.deepCopy();
        m.remove("syncedTo");
        String name = str(in, "name", "").trim();
        m.addProperty("name", name.isEmpty() ? "Imported build" : name.length() > 120 ? name.substring(0, 120) : name);
        if (!m.has("created") || !m.get("created").isJsonPrimitive()) m.addProperty("created", System.currentTimeMillis());
        String thumb = str(in, "thumb", "");
        if (!thumb.matches("^data:image/png;base64,[A-Za-z0-9+/=]*$")) m.addProperty("thumb", "");
        return m;
    }

    private static void checkBlocks(JsonObject m, byte[] pal, byte[] posBytes, byte[] blkBytes) throws IOException {
        String[] palette = GSON.fromJson(new String(pal, StandardCharsets.UTF_8), String[].class);
        if (palette == null || palette.length == 0) throw new IOException("bad palette");
        for (String s : palette) if (s == null || !STATE.matcher(s).matches()) throw new IOException("bad palette");
        if (posBytes.length % 4 != 0 || blkBytes.length % 2 != 0) throw new IOException("damaged block data");
        int[] pos = ints(posBytes), idx = shorts(blkBytes);
        if (pos.length != idx.length * 3) throw new IOException("block count mismatch");
        int sx = num(m, "sx"), sy = num(m, "sy"), sz = num(m, "sz");
        for (int i = 0; i < idx.length; i++) {
            int x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
            if (idx[i] >= palette.length || x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) {
                throw new IOException("block outside the item");
            }
        }
        if (!m.has("count")) {
            m.addProperty("count", idx.length);
        }
    }

    // ---- files ----

    private Path itemDir(String id) throws IOException {
        if (!ID.matcher(id).matches()) throw new IOException("bad id");
        return dir.resolve("items").resolve(id);
    }

    private Map<String, JsonObject> readIndex() {
        Map<String, JsonObject> out = new LinkedHashMap<>();
        Path f = dir.resolve("library.json");
        if (!Files.exists(f)) return out;
        try {
            JsonObject root = JsonParser.parseString(Files.readString(f)).getAsJsonObject();
            for (JsonElement el : root.getAsJsonArray("items")) {
                JsonObject o = el.getAsJsonObject();
                if (o.has("id")) out.put(o.get("id").getAsString(), o);
            }
        } catch (Exception e) {
            RustyBuildIt.LOG.error("Could not read the library index {}", f, e);
        }
        return out;
    }

    private void writeIndex(Map<String, JsonObject> index) throws IOException {
        Files.createDirectories(dir);
        JsonObject root = new JsonObject();
        root.addProperty("format", FORMAT);
        root.addProperty("version", VERSION);
        JsonArray items = new JsonArray();
        index.values().forEach(items::add);
        root.add("items", items);
        Path f = dir.resolve("library.json"), tmp = dir.resolve("library.json.part");
        Files.writeString(tmp, new GsonBuilder().disableHtmlEscaping().setPrettyPrinting().create().toJson(root));
        Files.move(tmp, f, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private static void deleteTree(Path d) throws IOException {
        if (!Files.exists(d)) return;
        try (Stream<Path> s = Files.walk(d)) {
            for (Path p : s.sorted(java.util.Comparator.reverseOrder()).toList()) Files.deleteIfExists(p);
        }
    }

    private static byte[] readLimited(InputStream in, long max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        long n = 0;
        int r;
        while ((r = in.read(buf)) > 0) {
            n += r;
            if (n > max) throw new IOException("A file in that zip is too big.");
            out.write(buf, 0, r);
        }
        return out.toByteArray();
    }

    private static boolean isJsonObject(byte[] b) {
        try {
            return JsonParser.parseString(new String(b, StandardCharsets.UTF_8)).isJsonObject();
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isNbt(byte[] b) {
        try {
            NbtIo.readCompressed(new ByteArrayInputStream(b), NbtAccounter.create(64L * 1024 * 1024));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static int[] ints(byte[] b) {
        ByteBuffer bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        int[] out = new int[b.length / 4];
        for (int i = 0; i < out.length; i++) out[i] = bb.getInt();
        return out;
    }

    private static int[] shorts(byte[] b) {
        ByteBuffer bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN);
        int[] out = new int[b.length / 2];
        for (int i = 0; i < out.length; i++) out[i] = bb.getShort() & 0xFFFF;
        return out;
    }

    static String str(JsonObject o, String k, String def) {
        JsonElement e = o.get(k);
        return e != null && e.isJsonPrimitive() ? e.getAsString() : def;
    }

    static int num(JsonObject o, String k) {
        JsonElement e = o.get(k);
        if (e == null || !e.isJsonPrimitive() || !e.getAsJsonPrimitive().isNumber()) return 0;
        double d = e.getAsDouble();
        return d == Math.floor(d) && Math.abs(d) < Integer.MAX_VALUE ? (int) d : 0;
    }

    private static String cleanName(String name, String fallback) {
        String n = name == null ? "" : name.trim();
        if (n.isEmpty()) n = fallback;
        return n.length() > 120 ? n.substring(0, 120) : n;
    }
}
