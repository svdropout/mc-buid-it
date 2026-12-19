package com.mcbuildit.edit;

import com.mcbuildit.BuildMode;
import com.mcbuildit.Network;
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
            default:
                break;
        }

        Box sel = Box.load(a, "sel");
        if (sel == null) throw new Problem("Select a region first.");
        checkSize(sel);
        switch (op) {
            case "copy": {
                s.clipboard = Clip.read(level, sel);
                return "Copied " + s.clipboard.count() + " blocks. Use Fill → Clipboard to place them.";
            }
            case "cut": {
                s.clipboard = Clip.read(level, sel);
                int n = s.clipboard.count();
                edit(p, "Cut", sel, () -> Fills.block(level, sel, Blocks.AIR.defaultBlockState(), Fills.Mode.ALL));
                return "Cut " + n + " blocks. Use Fill → Clipboard to place them.";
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
                edit(p, "Land fill", sel, () -> n[0] = Fills.land(level, sel, a.getBoolean("onlyEmpty"), a.getBoolean("match")));
                return "Filled " + n[0] + " blocks with land.";
            }
            case "paste": {
                if (s.clipboard == null) throw new Problem("The clipboard is empty: Copy in Select first.");
                Clip c = s.clipboard.transform(a.getInt("turns"), a.getBoolean("flipX"), a.getBoolean("flipZ"));
                Box dest = new Box(sel.x(), sel.y(), sel.z(), c.sx, c.sy, c.sz);
                checkSize(dest);
                edit(p, "Paste", dest, () -> c.write(level, dest.x(), dest.y(), dest.z(), a.getBoolean("skipAir")));
                return "Placed " + c.count() + " blocks at the selection's corner.";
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
