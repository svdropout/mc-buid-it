package com.rustybuildit.edit;

import com.rustybuildit.BuildMode;
import com.rustybuildit.ai.Design;
import com.google.gson.JsonObject;
import com.rustybuildit.Network;
import com.rustybuildit.library.LibraryStore;
import net.minecraft.core.Direction;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.registries.Registries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.neoforged.neoforge.network.PacketDistributor;

/**
 * Applies edits from the Build panel on the server, with a clipboard and undo/redo history per
 * player. Every edit snapshots the blocks it changes first, so undo restores them exactly.
 */
public final class EditService {
    private static final int MAX_HISTORY = 30;
    private static final long MAX_HISTORY_BLOCKS = 16_000_000;

    record Snapshot(ResourceKey<Level> dim, Box box, Clip blocks, String label) {}

    static final class Session {
        Clip clipboard;
        final Deque<Snapshot> undo = new ArrayDeque<>();
        final Deque<Snapshot> redo = new ArrayDeque<>();
    }

    private static final Map<UUID, Session> SESSIONS = new HashMap<>();

    static Session session(ServerPlayer p) {
        return SESSIONS.computeIfAbsent(p.getUUID(), k -> new Session());
    }

    public static void forget(ServerPlayer p) {
        SESSIONS.remove(p.getUUID());
    }

    /** Thrown to report a problem to the player. */
    static final class Problem extends RuntimeException {
        Problem(String m) { super(m); }
    }

    public static void handle(ServerPlayer p, String op, CompoundTag args) {
        CompoundTag info = new CompoundTag();
        String message;
        boolean ok = true;
        try {
            // Only players in Build mode may edit (entering it already needs operator rights).
            if (!BuildMode.isActive(p)) throw new Problem("Use /gamemode build first.");
            message = run(p, op, args, info);
        } catch (Problem e) {
            ok = false;
            message = e.getMessage();
        }
        Session s = session(p);
        if (s.clipboard != null) info.put("clip", s.clipboard.info());
        if (!s.undo.isEmpty()) info.putString("undo", s.undo.peek().label());
        if (!s.redo.isEmpty()) info.putString("redo", s.redo.peek().label());
        lastResult = new Network.EditResult(ok, message, info);
        if (p.connection != null && p.connection.hasChannel(Network.EditResult.TYPE)) PacketDistributor.sendToPlayer(p, lastResult);
    }

    /** The last result sent (for tests). */
    public static Network.EditResult lastResult;

    private static String run(ServerPlayer p, String op, CompoundTag a, CompoundTag info) {
        ServerLevel level = p.serverLevel();
        Session s = session(p);
        switch (op) {
            case "sync":
                return "";
            case "places":
                info.put("places", com.rustybuildit.places.Places.gather(p));
                return "";
            case "teleport": {
                String dim = a.contains("yaw")
                        ? com.rustybuildit.places.Places.teleport(p, a.getString("dim"), a.getInt("x"), a.getInt("y"), a.getInt("z"),
                                a.getFloat("yaw"), Math.max(-90f, Math.min(90f, a.getFloat("pitch"))))
                        : com.rustybuildit.places.Places.teleport(p, a.getString("dim"), a.getInt("x"), a.getInt("y"), a.getInt("z"));
                if (dim == null) throw new Problem("That dimension isn't loaded on this server.");
                String title = a.getString("title");
                return "Flew to " + (title.isEmpty() ? a.getInt("x") + " " + a.getInt("y") + " " + a.getInt("z") : title) + ".";
            }
            case "undo": {
                Snapshot snap = s.undo.poll();
                if (snap == null) throw new Problem("Nothing to undo.");
                s.redo.push(restore(p, snap));
                return "Undid " + snap.label() + ".";
            }
            case "redo": {
                Snapshot snap = s.redo.poll();
                if (snap == null) throw new Problem("Nothing to redo.");
                s.undo.push(restore(p, snap));
                return "Redid " + snap.label() + ".";
            }
            case "lib_save_clip": {
                // The clipboard as it was copied (Paste's rotate/flip settings don't apply).
                if (s.clipboard == null) throw new Problem("The clipboard is empty: Copy or Cut in Select first.");
                Clip c = s.clipboard.crop(null);
                if (c == null) throw new Problem("The clipboard is empty (only air), so there is nothing to save.");
                JsonObject source = new JsonObject();
                source.addProperty("world", p.server.getWorldData().getLevelName());
                source.addProperty("dim", level.dimension().location().toString());
                return saveToLibrary(a, c, source, info);
            }
            default:
                break;
        }

        Box sel = Box.load(a, "sel");
        if (sel == null) throw new Problem("Select a region first.");
        checkSize(sel);
        switch (op) {
            case "copy": {
                s.clipboard = Clip.read(level, sel);
                return "Copied " + s.clipboard.count() + " blocks. Press Paste to place them.";
            }
            case "cut": {
                s.clipboard = Clip.read(level, sel);
                int n = s.clipboard.count();
                edit(p, "Cut", sel, () -> Fills.block(level, sel, Blocks.AIR.defaultBlockState(), Fills.Mode.ALL));
                return "Cut " + n + " blocks. Press Paste to place them.";
            }
            case "clear": {
                int[] n = {0};
                edit(p, "Clear", sel, () -> n[0] = Fills.block(level, sel, Blocks.AIR.defaultBlockState(), Fills.Mode.ALL));
                return "Cleared " + n[0] + " blocks.";
            }
            case "fill_block": {
                BlockState state = parseBlock(level, a.getString("block"));
                Fills.Mode mode = Fills.Mode.values()[Math.floorMod(a.getInt("mode"), 3)];
                int[] n = {0};
                edit(p, "Fill", sel, () -> n[0] = Fills.block(level, sel, state, mode));
                return "Filled " + n[0] + " blocks with " + a.getString("block") + ".";
            }
            case "fill_land": {
                int[] n = {0};
                Fills.Ground g = Fills.Ground.byName(a.getString("ground"));
                boolean hills = !"flat".equals(a.getString("shape"));
                edit(p, hills ? "Land (hills)" : "Land", sel, () -> n[0] = Fills.land(level, sel, g, hills, a.getBoolean("onlyEmpty")));
                return (hills ? "Made hills: " : "Filled with land: ") + n[0] + " blocks changed.";
            }
            case "paste": {
                if (s.clipboard == null) throw new Problem("The clipboard is empty: Copy or Cut first.");
                Clip c = s.clipboard.transform(a.getInt("turns"), a.getBoolean("flipX"), a.getBoolean("flipZ"));
                Box dest = placeAt(sel, a, c);
                edit(p, "Paste", dest, () -> c.write(level, dest.x(), dest.y(), dest.z(), a.getBoolean("skipAir")));
                info.put("sel", dest.save());
                return "Placed " + c.count() + " blocks at the selection's corner. The selection now covers them.";
            }
            case "lib_save": {
                Clip c = Clip.read(level, sel).crop(null);
                if (c == null) throw new Problem("The selection is empty (only air), so there is nothing to save.");
                JsonObject source = new JsonObject();
                source.addProperty("world", p.server.getWorldData().getLevelName());
                source.addProperty("dim", level.dimension().location().toString());
                source.addProperty("x", sel.x());
                source.addProperty("y", sel.y());
                source.addProperty("z", sel.z());
                return saveToLibrary(a, c, source, info);
            }
            case "lib_place": {
                LibraryStore.Item item = LibraryStore.get().find(a.getString("id"));
                if (item == null) throw new Problem("That item isn't in the library any more.");
                if (item.sx() > Box.MAX_SIDE || item.sy() > Box.MAX_SIDE || item.sz() > Box.MAX_SIDE) {
                    throw new Problem("\"" + item.name() + "\" is too big to place here (sides up to " + Box.MAX_SIDE + ").");
                }
                java.util.List<String> unknown = new java.util.ArrayList<>();
                Clip loaded;
                try {
                    loaded = LibraryStore.get().load(item.id(), level.registryAccess().lookupOrThrow(Registries.BLOCK), unknown);
                } catch (java.io.IOException e) {
                    throw new Problem("Couldn't read \"" + item.name() + "\": " + e.getMessage());
                }
                Clip c = loaded.transform(a.getInt("turns"), a.getBoolean("flipX"), a.getBoolean("flipZ"));
                Box dest = placeAt(sel, a, c);
                edit(p, "Place " + item.name(), dest, () -> c.write(level, dest.x(), dest.y(), dest.z(), a.getBoolean("skipAir")));
                info.put("sel", dest.save());
                String msg = "Placed \"" + item.name() + "\" (" + c.count() + " blocks). The selection now covers it.";
                if (!unknown.isEmpty()) {
                    msg += " " + unknown.size() + " block type" + (unknown.size() == 1 ? "" : "s")
                            + " this game doesn't have became air (e.g. " + unknown.get(0) + ").";
                }
                return msg;
            }
            case "ai_look": {
                // Before a design: the blocks there now, for "Update existing blocks". Read here
                // because the player's own copy can be behind (after an undo) or not loaded (far away).
                checkAiSize(sel);
                if (!a.getBoolean("modify")) return "";
                String existing;
                try {
                    existing = com.rustybuildit.ai.ExistingBlocks.describe(Clip.read(level, sel));
                } catch (IllegalArgumentException e) {
                    throw new Problem(e.getMessage());
                }
                if (existing == null) {
                    throw new Problem("There's nothing in the selection to update. Turn off \"Update existing blocks\" to build something new.");
                }
                info.putByteArray("existing", existing.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                return "";
            }
            case "ai_build": {
                // An Opus design, already made on the player's computer: build it in the selection.
                checkAiSize(sel);
                Design design;
                try {
                    design = Design.fromTag(a.getCompound("design")).sanitize(sel.sx(), sel.sy(), sel.sz()).design();
                } catch (IllegalArgumentException e) {
                    throw new Problem("The design couldn't be read.");
                }
                Design.Rendered r;
                try {
                    r = design.render(sel.sx(), sel.sy(), sel.sz(), b -> lookupBlock(level, b));
                } catch (IllegalArgumentException e) {
                    throw new Problem(e.getMessage());
                }
                int changed = r.changed();
                if (a.getBoolean("modify")) {
                    // Blocks the design repeats as they are stay untouched, so a chest it lists keeps its contents.
                    BlockState[] now = Clip.read(level, sel).states, to = r.clip().states;
                    for (int i = 0; i < to.length; i++) {
                        if (to[i] != null && to[i] == now[i]) {
                            to[i] = null;
                            changed--;
                        }
                    }
                    if (changed == 0) throw new Problem("AI didn't change anything. Try rewording the request.");
                }
                String label = "AI: " + design.title();
                edit(p, label, sel, () -> r.clip().write(level, sel.x(), sel.y(), sel.z(), false));
                info.putInt("ai_changed", changed);
                String msg = "Built \"" + design.title() + "\": " + changed + " blocks changed.";
                if (!r.unknown().isEmpty()) {
                    msg += " Skipped " + r.unknown().size() + " block type" + (r.unknown().size() == 1 ? "" : "s")
                            + " this game doesn't have (e.g. " + r.unknown().get(0) + ").";
                }
                return msg;
            }
            case "transform": {
                int turns = a.getInt("turns");
                boolean fx = a.getBoolean("flipX"), fz = a.getBoolean("flipZ"), dup = a.getBoolean("duplicate");
                int dx = a.getInt("dx"), dy = a.getInt("dy"), dz = a.getInt("dz");
                if (Math.floorMod(turns, 4) == 0 && !fx && !fz && dx == 0 && dy == 0 && dz == 0) {
                    throw new Problem("Nothing to do: set a move, rotation or flip.");
                }
                Clip c = Clip.read(level, sel).transform(turns, fx, fz);
                // Turning keeps the selection's center where it is.
                Box dest = new Box(sel.x() + (sel.sx() - c.sx) / 2 + dx, sel.y() + dy, sel.z() + (sel.sz() - c.sz) / 2 + dz, c.sx, c.sy, c.sz);
                Box affected = sel.union(dest);
                checkSize(affected);
                edit(p, dup ? "Duplicate" : "Transform", affected, () -> {
                    if (!dup) Fills.block(level, sel, Blocks.AIR.defaultBlockState(), Fills.Mode.ALL);
                    c.write(level, dest.x(), dest.y(), dest.z(), a.getBoolean("skipAir"));
                });
                info.put("sel", dest.save());
                return (dup ? "Duplicated " : "Moved ") + c.count() + " blocks. The selection follows them.";
            }
            default:
                throw new Problem("Unknown action " + op + ".");
        }
    }

    static String saveToLibrary(CompoundTag a, Clip c, JsonObject source, CompoundTag info) {
        if (a.getString("name").isBlank()) throw new Problem("Enter a name for the new library item.");
        LibraryStore.Item item;
        try {
            item = LibraryStore.get().save(a.getString("name"), c, source);
        } catch (java.io.IOException e) {
            throw new Problem("Couldn't save to the library: " + e.getMessage());
        }
        info.putBoolean("library", true);
        info.putString("saved", item.id());
        return "Saved \"" + item.name() + "\" to the Library (" + item.count() + " blocks).";
    }

    /**
     * Where a placed clip goes: grown from the selection's lower front right corner the way the
     * selection grows (seen from the facing the client sends), or at its minimum corner.
     */
    static Box placeAt(Box sel, CompoundTag a, Clip c) {
        if (c.sx > Box.MAX_SIDE || c.sy > Box.MAX_SIDE || c.sz > Box.MAX_SIDE) throw new Problem("That's too big to place.");
        Box dest = a.contains("facing")
                ? sel.placeAtCorner(Direction.from2DDataValue(a.getInt("facing")), c.sx, c.sy, c.sz)
                : new Box(sel.x(), sel.y(), sel.z(), c.sx, c.sy, c.sz);
        checkSize(dest);
        return dest;
    }

    private static void checkAiSize(Box sel) {
        if (sel.sx() < Design.MIN_SIDE || sel.sz() < Design.MIN_SIDE || sel.sy() < Design.MIN_SIDE
                || sel.sx() > Design.MAX_SIDE || sel.sz() > Design.MAX_SIDE || sel.sy() > Design.MAX_HEIGHT) {
            throw new Problem("For AI, keep the selection within " + Design.MAX_SIDE + "×" + Design.MAX_SIDE
                    + " and " + Design.MAX_HEIGHT + " tall, and at least 3×3×3.");
        }
    }

    static void checkSize(Box b) {
        if (b.volume() > Box.MAX_VOLUME) {
            throw new Problem("Too big: " + b.describe() + " is " + b.volume() + " blocks (the limit is " + Box.MAX_VOLUME + ").");
        }
    }

    static BlockState parseBlock(ServerLevel level, String text) {
        try {
            return BlockStateParser.parseForBlock(level.registryAccess().lookupOrThrow(Registries.BLOCK), text.trim(), false).blockState();
        } catch (Exception e) {
            throw new Problem("Unknown block \"" + text + "\". Try e.g. stone, oak_planks or glass.");
        }
    }

    /**
     * A block state from its text, e.g. "minecraft:oak_stairs[facing=east]"; with properties this
     * game doesn't know, the block's default state; null for an unknown block.
     */
    public static BlockState lookupBlock(net.minecraft.world.level.Level level, String text) {
        var blocks = level.registryAccess().lookupOrThrow(Registries.BLOCK);
        try {
            return BlockStateParser.parseForBlock(blocks, text, false).blockState();
        } catch (Exception e) {
            int i = text.indexOf('[');
            if (i < 0) return null;
            try {
                return BlockStateParser.parseForBlock(blocks, text.substring(0, i), false).blockState();
            } catch (Exception e2) {
                return null;
            }
        }
    }

    /** Snapshots `box`, runs the edit, and records it for undo. */
    static void edit(ServerPlayer p, String label, Box box, Runnable change) {
        Session s = session(p);
        Clip before = Clip.read(p.serverLevel(), box);
        change.run();
        s.undo.push(new Snapshot(p.serverLevel().dimension(), box, before, label));
        s.redo.clear();
        trim(s.undo);
    }

    /** Puts a snapshot's blocks back; returns the snapshot that reverses this. */
    static Snapshot restore(ServerPlayer p, Snapshot snap) {
        ServerLevel level = p.server.getLevel(snap.dim());
        if (level == null) throw new Problem("That dimension isn't loaded.");
        Clip now = Clip.read(level, snap.box());
        snap.blocks().write(level, snap.box().x(), snap.box().y(), snap.box().z(), false);
        return new Snapshot(snap.dim(), snap.box(), now, snap.label());
    }

    static void trim(Deque<Snapshot> d) {
        long total = 0;
        int n = 0;
        var it = d.iterator();
        while (it.hasNext()) {
            Snapshot s = it.next();
            total += s.blocks().volume();
            if (++n > MAX_HISTORY || total > MAX_HISTORY_BLOCKS) it.remove();
        }
    }

    private EditService() {}
}
