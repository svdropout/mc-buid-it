package com.rustybuildit.ai;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.rustybuildit.edit.Clip;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.world.level.block.state.BlockState;

/**
 * An Opus design: a title, a description and shape operations inside the selected area, the
 * same format the website uses (web/src/build/designSchema.ts and design.ts), so plans move between
 * the two in library backups. Coordinates are relative to the area: x west→east (0..w-1),
 * y bottom→top (0..h-1), z north→south (0..d-1).
 */
public record Design(String title, String description, List<Op> operations) {
    public enum Kind { FILL, HOLLOW, WALLS, OUTLINE, CLEAR, ELLIPSOID, CYLINDER, STAIRS;
        public String id() { return name().toLowerCase(Locale.ROOT); }
        static Kind of(String s) {
            for (Kind k : values()) if (k.id().equals(s)) return k;
            return null;
        }
    }

    public record Op(Kind kind, int x1, int y1, int z1, int x2, int y2, int z2, String block) {}

    public static final int MAX_SIDE = 64, MAX_HEIGHT = 96, MIN_SIDE = 3, MAX_OPS = 4000, MAX_BLOCKS = 400_000;
    /** Air kept above each step of a flight, so players can walk up without hitting their heads. */
    public static final int STAIR_HEADROOM = 3;
    public static final String AIR = "minecraft:air";

    private static final Pattern STATE_RE =
            Pattern.compile("^(minecraft:)?[a-z0-9_]+(\\[[a-z0-9_]+=[a-z0-9_]+(,[a-z0-9_]+=[a-z0-9_]+)*\\])?$");
    private static final Pattern FACING = Pattern.compile("[\\[,]facing=(north|south|east|west)[\\],]");

    // ---- reading -------------------------------------------------------------------

    /**
     * Reads the JSON Opus returned (the structured-output schema guarantees the shape, but this
     * is checked anyway). Throws IllegalArgumentException if it isn't a design.
     */
    public static Design fromJson(JsonObject o) {
        try {
            String title = o.get("title").getAsString();
            String description = o.get("description").getAsString();
            List<Op> ops = new ArrayList<>();
            for (JsonElement e : o.getAsJsonArray("operations")) {
                JsonObject p = e.getAsJsonObject();
                Kind k = Kind.of(p.get("kind").getAsString());
                if (k == null) throw new IllegalArgumentException("unknown kind");
                ops.add(new Op(k, i(p, "x1"), i(p, "y1"), i(p, "z1"), i(p, "x2"), i(p, "y2"), i(p, "z2"),
                        p.has("block") && !p.get("block").isJsonNull() ? p.get("block").getAsString() : ""));
            }
            return new Design(title, description, ops);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Not a design: " + e.getMessage(), e);
        }
    }

    private static int i(JsonObject p, String k) {
        double v = p.get(k).getAsDouble();
        if (!Double.isFinite(v)) throw new IllegalArgumentException(k);
        return (int) Math.round(Math.max(-1e6, Math.min(1e6, v)));
    }

    public JsonObject toJson() {
        JsonObject o = new JsonObject();
        o.addProperty("title", title);
        o.addProperty("description", description);
        JsonArray a = new JsonArray();
        for (Op op : operations) {
            JsonObject p = new JsonObject();
            p.addProperty("kind", op.kind().id());
            p.addProperty("x1", op.x1()); p.addProperty("y1", op.y1()); p.addProperty("z1", op.z1());
            p.addProperty("x2", op.x2()); p.addProperty("y2", op.y2()); p.addProperty("z2", op.z2());
            p.addProperty("block", op.block());
            a.add(p);
        }
        o.add("operations", a);
        return o;
    }

    /**
     * The plan saved with a library item (the website's SavedPlan): what was asked for, the
     * design, and the w × h × d area it was made for. `images` are the smaller kept copies.
     */
    public JsonObject plan(String prompt, String model, long created, int w, int h, int d, List<DesignRequest.Image> images) {
        JsonObject plan = new JsonObject();
        plan.addProperty("version", 1);
        plan.addProperty("prompt", prompt);
        plan.addProperty("model", model);
        plan.addProperty("created", created);
        plan.addProperty("w", w);
        plan.addProperty("d", d);
        plan.addProperty("h", h);
        plan.add("mask", com.google.gson.JsonNull.INSTANCE); // the whole box
        plan.add("design", toJson());
        if (!images.isEmpty()) {
            JsonArray a = new JsonArray();
            for (DesignRequest.Image i : images) {
                JsonObject o = new JsonObject();
                o.addProperty("mediaType", i.mediaType());
                o.addProperty("data", i.data());
                a.add(o);
            }
            plan.add("images", a);
        }
        return plan;
    }

    /** The structured-output JSON schema Opus must follow (the website's Design schema). */
    public static JsonObject jsonSchema() {
        JsonObject op = new JsonObject();
        op.addProperty("type", "object");
        JsonObject props = new JsonObject();
        JsonObject kind = new JsonObject();
        JsonArray kinds = new JsonArray();
        for (Kind k : Kind.values()) kinds.add(k.id());
        kind.add("enum", kinds);
        kind.addProperty("description",
                "fill = solid box; hollow = box shell with air inside; walls = the four vertical sides only; "
                        + "outline = the 12 edges only; clear = set the box to air; "
                        + "ellipsoid = the ellipsoid that fits inside the box; cylinder = the vertical cylinder that fits inside the box; "
                        + "stairs = a walkable flight of stairs climbing one block per step toward the block's facing, from y1 up to and "
                        + "including y2 (placed after all other operations, with headroom cleared above it)");
        props.add("kind", kind);
        for (String c : new String[] {"x1", "y1", "z1", "x2", "y2", "z2"}) {
            JsonObject n = new JsonObject();
            n.addProperty("type", "integer");
            props.add(c, n);
        }
        JsonObject block = new JsonObject();
        block.addProperty("type", "string");
        block.addProperty("description", "Block state, e.g. \"minecraft:oak_stairs[facing=north,half=bottom]\". Ignored for clear.");
        props.add("block", block);
        op.add("properties", props);
        op.addProperty("additionalProperties", false);
        JsonArray req = new JsonArray();
        for (String r : new String[] {"kind", "x1", "y1", "z1", "x2", "y2", "z2", "block"}) req.add(r);
        op.add("required", req);

        JsonObject root = new JsonObject();
        root.addProperty("type", "object");
        JsonObject rp = new JsonObject();
        JsonObject t = new JsonObject();
        t.addProperty("type", "string");
        t.addProperty("description", "Short name for the build");
        rp.add("title", t);
        JsonObject d = new JsonObject();
        d.addProperty("type", "string");
        d.addProperty("description", "One or two sentences describing the design");
        rp.add("description", d);
        JsonObject ops = new JsonObject();
        ops.addProperty("type", "array");
        ops.addProperty("description", "Applied in order; later operations overwrite earlier ones");
        ops.add("items", op);
        rp.add("operations", ops);
        root.add("properties", rp);
        root.addProperty("additionalProperties", false);
        JsonArray rr = new JsonArray();
        rr.add("title");
        rr.add("description");
        rr.add("operations");
        root.add("required", rr);
        return root;
    }

    // ---- checking ------------------------------------------------------------------

    /** A design kept inside a w × h × d area, and how many operations were dropped. */
    public record Clean(Design design, int dropped) {}

    /** Keeps operations inside the area and drops malformed ones (the website's sanitizeDesign). */
    public Clean sanitize(int w, int h, int d) {
        int dropped = Math.max(0, operations.size() - MAX_OPS);
        List<Op> ops = new ArrayList<>();
        for (Op op : operations.subList(0, Math.min(operations.size(), MAX_OPS))) {
            String block = op.kind() == Kind.CLEAR ? AIR : op.block().trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", "");
            if (!STATE_RE.matcher(block).matches()) {
                dropped++;
                continue;
            }
            // A flight needs a stairs block with a facing; anything else is drawn as a plain fill.
            Kind kind = op.kind() == Kind.STAIRS && !(block.matches(".*_stairs(\\[.*|$)") && stairFacing(block) != null) ? Kind.FILL : op.kind();
            int[] x = fix(op.x1(), op.x2(), w - 1), y = fix(op.y1(), op.y2(), h - 1), z = fix(op.z1(), op.z2(), d - 1);
            ops.add(new Op(kind, x[0], y[0], z[0], x[1], y[1], z[1], normalize(block)));
        }
        return new Clean(new Design(clip(title, 200), clip(description, 2000), ops), dropped);
    }

    private static int[] fix(int a, int b, int hi) {
        int p = Math.min(a, b), q = Math.max(a, b);
        return new int[] {Math.max(0, Math.min(hi, p)), Math.max(0, Math.min(hi, q))};
    }

    private static String clip(String s, int n) {
        return s.length() > n ? s.substring(0, n) : s;
    }

    /** Adds the namespace and sorts the properties, like the website's normalizeState. */
    static String normalize(String s) {
        int i = s.indexOf('[');
        String name = i < 0 ? s : s.substring(0, i);
        if (!name.contains(":")) name = "minecraft:" + name;
        if (i < 0) return name;
        Map<String, String> props = new TreeMap<>();
        for (String kv : s.substring(i + 1, s.lastIndexOf(']')).split(",")) {
            String[] p = kv.split("=", 2);
            if (p.length == 2) props.put(p[0].trim(), p[1].trim());
        }
        if (props.isEmpty()) return name;
        StringBuilder b = new StringBuilder(name).append('[');
        props.forEach((k, v) -> b.append(k).append('=').append(v).append(','));
        b.setCharAt(b.length() - 1, ']');
        return b.toString();
    }

    /** Which way a stairs block faces (the way the flight climbs), or null. */
    static String stairFacing(String block) {
        Matcher m = FACING.matcher(block);
        return m.find() ? m.group(1) : null;
    }

    /** The steps of a flight, as {x, y, z} triples (the website's stairSteps). */
    static List<int[]> stairSteps(Op op) {
        String f = stairFacing(op.block());
        List<int[]> steps = new ArrayList<>();
        if (f == null) return steps;
        for (int k = 0; k <= op.y2() - op.y1(); k++) {
            int y = op.y1() + k;
            if (f.equals("east") || f.equals("west")) {
                int x = f.equals("east") ? op.x1() + k : op.x2() - k;
                for (int z = op.z1(); z <= op.z2(); z++) steps.add(new int[] {x, y, z});
            } else {
                int z = f.equals("south") ? op.z1() + k : op.z2() - k;
                for (int x = op.x1(); x <= op.x2(); x++) steps.add(new int[] {x, y, z});
            }
        }
        return steps;
    }

    // ---- building ------------------------------------------------------------------

    /** What render() made: the blocks (null where the design doesn't touch), and notes. */
    public record Rendered(Clip clip, int changed, List<String> unknown) {}

    /**
     * Expands the operations into a w × h × d clip (the website's designChanges). Positions the
     * design doesn't touch are gaps (null), so placing it leaves those blocks as they are.
     * `lookup` turns a block state string into a state, or null if this game doesn't have it;
     * operations with such blocks are skipped and listed in `unknown`.
     */
    public Rendered render(int w, int h, int d, Function<String, BlockState> lookup) {
        BlockState[] out = new BlockState[w * h * d];
        Map<String, BlockState> cache = new HashMap<>();
        Map<String, Boolean> missing = new LinkedHashMap<>();
        Function<String, BlockState> state = s -> {
            BlockState b = cache.computeIfAbsent(s, k -> {
                BlockState v = lookup.apply(k);
                return v;
            });
            if (b == null) missing.put(s, true);
            return b;
        };
        BlockState air = state.apply(AIR);
        for (Op op : operations) {
            if (op.kind() == Kind.STAIRS) continue; // below, after everything else
            BlockState block = op.kind() == Kind.CLEAR ? air : state.apply(op.block());
            if (block == null) continue;
            boolean round = op.kind() == Kind.ELLIPSOID || op.kind() == Kind.CYLINDER;
            int sx = op.x2() - op.x1() + 1, sy = op.y2() - op.y1() + 1, sz = op.z2() - op.z1() + 1;
            for (int y = op.y1(); y <= op.y2(); y++) {
                for (int z = op.z1(); z <= op.z2(); z++) {
                    for (int x = op.x1(); x <= op.x2(); x++) {
                        if (round && !inside(op.kind() == Kind.ELLIPSOID, op.x1(), op.y1(), op.z1(), sx, sy, sz, x, y, z)) continue;
                        boolean ex = x == op.x1() || x == op.x2(), ey = y == op.y1() || y == op.y2(), ez = z == op.z1() || z == op.z2();
                        BlockState s = block;
                        if (op.kind() == Kind.HOLLOW && !(ex || ey || ez)) s = air;
                        if (op.kind() == Kind.WALLS && !(ex || ez)) continue;
                        if (op.kind() == Kind.OUTLINE && (b(ex) + b(ey) + b(ez)) < 2) continue;
                        out[(y * d + z) * w + x] = s;
                    }
                }
            }
        }
        // Flights go in last, so a floor or room placed after them can't cover the top step.
        // First clear headroom above every step (this also opens the stairwell in the floor
        // above), then place the steps, so one flight's headroom never removes another's steps.
        List<Op> flights = new ArrayList<>();
        for (Op op : operations) if (op.kind() == Kind.STAIRS && state.apply(op.block()) != null) flights.add(op);
        for (Op op : flights) {
            for (int[] s : stairSteps(op)) {
                for (int i = 1; i <= STAIR_HEADROOM; i++) put(out, w, h, d, s[0], s[1] + i, s[2], air);
            }
        }
        for (Op op : flights) {
            BlockState block = state.apply(op.block());
            for (int[] s : stairSteps(op)) put(out, w, h, d, s[0], s[1], s[2], block);
        }
        int changed = 0;
        for (BlockState s : out) if (s != null) changed++;
        if (changed > MAX_BLOCKS) throw new IllegalArgumentException("The design is too large to build.");
        return new Rendered(new Clip(w, h, d, out, new HashMap<>()), changed, new ArrayList<>(missing.keySet()));
    }

    private static int b(boolean v) {
        return v ? 1 : 0;
    }

    private static void put(BlockState[] out, int w, int h, int d, int x, int y, int z, BlockState s) {
        if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d) return;
        out[(y * d + z) * w + x] = s;
    }

    /** The website's shapes.ts inside() for spheres and cylinders: tests block centers. */
    static boolean inside(boolean sphere, int ox, int oy, int oz, int sx, int sy, int sz, int px, int py, int pz) {
        double u = (px + 0.5 - ox) / sx, v = (py + 0.5 - oy) / sy, w = (pz + 0.5 - oz) / sz;
        if (u < 0 || u > 1 || v < 0 || v > 1 || w < 0 || w > 1) return false;
        double a = 2 * u - 1, c = 2 * w - 1;
        if (sphere) {
            double b = 2 * v - 1;
            return a * a + b * b + c * c <= 1.0001;
        }
        return a * a + c * c <= 1.0001;
    }

    // ---- sending to the server -------------------------------------------------------

    /** Compact NBT: a block palette and eight ints per operation (a big design is ~130 KB). */
    public CompoundTag toTag() {
        CompoundTag t = new CompoundTag();
        t.putString("title", title);
        t.putString("description", description);
        Map<String, Integer> pal = new LinkedHashMap<>();
        int[] ops = new int[operations.size() * 8];
        int i = 0;
        for (Op op : operations) {
            int p = pal.computeIfAbsent(op.block(), k -> pal.size());
            ops[i++] = op.kind().ordinal();
            ops[i++] = op.x1(); ops[i++] = op.y1(); ops[i++] = op.z1();
            ops[i++] = op.x2(); ops[i++] = op.y2(); ops[i++] = op.z2();
            ops[i++] = p;
        }
        ListTag palette = new ListTag();
        for (String s : pal.keySet()) palette.add(StringTag.valueOf(s));
        t.put("palette", palette);
        t.putIntArray("ops", ops);
        return t;
    }

    public static Design fromTag(CompoundTag t) {
        ListTag palette = t.getList("palette", Tag.TAG_STRING);
        int[] a = t.getIntArray("ops");
        if (a.length % 8 != 0 || a.length / 8 > MAX_OPS) throw new IllegalArgumentException("Bad design data.");
        List<Op> ops = new ArrayList<>();
        Kind[] kinds = Kind.values();
        for (int i = 0; i < a.length; i += 8) {
            if (a[i] < 0 || a[i] >= kinds.length || a[i + 7] < 0 || a[i + 7] >= palette.size()) {
                throw new IllegalArgumentException("Bad design data.");
            }
            ops.add(new Op(kinds[a[i]], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5], a[i + 6], palette.getString(a[i + 7])));
        }
        return new Design(t.getString("title"), t.getString("description"), ops);
    }
}
