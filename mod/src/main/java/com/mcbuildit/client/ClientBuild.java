package com.mcbuildit.client;

import com.mcbuildit.Network;
import com.mcbuildit.edit.Box;
import net.minecraft.client.Minecraft;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.neoforged.neoforge.network.PacketDistributor;

/** The Build tab's state on the client: the selection, tool settings, and the last server reply. */
public final class ClientBuild {
    public enum Section { SELECT, TRANSFORM, FILL }
    public enum FillKind { BLOCK, LAND, AI }

    /** Default width, height, depth of a new selection. */
    public static final int[] DEFAULT_SIZE = {9, 7, 9};

    public static Box selection;
    /** The dimension the selection was made in (e.g. "minecraft:overworld"); null with no selection. */
    public static String selectionDim;
    /**
     * The way the player faced when placing the selection. The clicked corner is the box's
     * lower front right corner: width runs to the player's left, depth away from them.
     */
    public static Direction facing = Direction.NORTH;
    public static Section section = Section.SELECT;
    public static FillKind fillKind = FillKind.BLOCK;

    // Fill → Block / Land
    public static String fillBlock = "stone";
    public static int fillMode; // 0 all, 1 empty only, 2 solid only
    public static com.mcbuildit.edit.Fills.Ground landGround = com.mcbuildit.edit.Fills.Ground.AUTO;
    public static boolean landHills = true, landOnlyEmpty = true;
    /** Numpad keys move the corner (true) or change the size (false); numpad 1 switches. */
    public static boolean numpadMovesCorner;

    // Transform
    public static int moveX, moveY, moveZ, turns;
    public static boolean flipX, flipZ, duplicate, transformSkipAir;

    // Select → Paste
    public static int pasteTurns;
    public static boolean pasteFlipX, pasteFlipZ, pasteSkipAir = true;

    // Library
    public static String libSelected; // item id
    public static int[] libSelectedSize;
    public static int libTurns;
    public static boolean libFlipX, libFlipZ, libSkipAir = true;
    /** True while the Library tab is showing (for the preview outline). */
    public static boolean libraryOpen;
    /** Called when the server changed the library (a save). */
    public static Runnable onLibraryChanged = () -> {};

    /** Where Library → Place would put the selected item. */
    public static Box libraryPreview() {
        if (selection == null || libSelectedSize == null) return null;
        return placed(libSelectedSize, libTurns);
    }

    // From the server
    public static int[] clipSize; // null = empty clipboard
    public static int clipCount;
    public static String undoLabel, redoLabel;
    public static String status = "";
    public static boolean statusOk = true;
    public static boolean busy;

    /** Run once with the next server reply (AI Fill uses it to chain steps). */
    static java.util.function.Consumer<Network.EditResult> afterResult;

    /** The server's list for the Places tab (see places.Places), and who to tell when it arrives. */
    public static net.minecraft.nbt.ListTag places;
    public static Runnable onPlacesChanged = () -> {};
    /** Block types outlined through walls (Blocks tab). */
    public static final java.util.Set<net.minecraft.world.level.block.Block> outlined = new java.util.LinkedHashSet<>();

    /** Called when anything here changes, so an open Build panel can refresh. */
    public static Runnable onChange = () -> {};

    /**
     * Puts the box's lower front right corner on the block in front of the clicked face (click
     * the top of the ground and the box sits on it). Keeps the current width/height/depth.
     */
    public static void placeAt(BlockHitResult hit, Direction playerFacing) {
        int[] dims = selection != null ? relDims(selection, facing) : DEFAULT_SIZE.clone();
        facing = playerFacing.getAxis().isHorizontal() ? playerFacing : Direction.NORTH;
        selection = boxFrom(hit.getBlockPos().relative(hit.getDirection()), facing, dims[0], dims[1], dims[2]);
        noteDim();
        onChange.run();
    }

    /** Numpad sizing: axis 0 width, 1 height, 2 depth; the clicked corner stays put. */
    public static void resize(int axis, int delta) {
        if (selection == null) return;
        BlockPos a = anchorOf(selection, facing);
        int[] dims = relDims(selection, facing);
        dims[axis] = Math.max(1, Math.min(Box.MAX_SIDE, dims[axis] + delta));
        selection = boxFrom(a, facing, dims[0], dims[1], dims[2]);
        onChange.run();
    }

    /** The anchor (the clicked corner, lower front right seen from `facing`) as x, y, z. */
    public static int[] anchorXyz(Box b) {
        BlockPos a = anchorOf(b, facing);
        return new int[] {a.getX(), a.getY(), a.getZ()};
    }

    /**
     * Sets one world-axis size (0 X, 1 Y, 2 Z) of `b` and makes it the selection. The anchor stays
     * where it is and the box grows or shrinks on the side away from it.
     */
    public static void setWorldSize(Box b, int axis, int size) {
        int[] z = {b.sx(), b.sy(), b.sz()};
        z[axis] = Math.max(1, Math.min(Box.MAX_SIDE, size));
        setSelection(b.placeAtCorner(facing, z[0], z[1], z[2]));
    }

    /**
     * Numpad corner mode: axis 0 moves the box to your left (+) or right (−), 1 up or down, 2
     * away from you or back. The size stays.
     */
    public static void moveCorner(int axis, int delta) {
        if (selection == null) return;
        Direction d = axis == 0 ? facing.getCounterClockWise() : axis == 1 ? Direction.UP : facing;
        selection = selection.moved(d.getStepX() * delta, d.getStepY() * delta, d.getStepZ() * delta);
        onChange.run();
    }

    /** Puts the corner on a block position itself (in the air), keeping the size. */
    public static void placeCornerAt(BlockPos corner, Direction playerFacing) {
        int[] dims = selection != null ? relDims(selection, facing) : DEFAULT_SIZE.clone();
        facing = playerFacing.getAxis().isHorizontal() ? playerFacing : Direction.NORTH;
        selection = boxFrom(corner, facing, dims[0], dims[1], dims[2]);
        noteDim();
        onChange.run();
    }

    static int[] relDims(Box b, Direction f) {
        return b.relDims(f);
    }

    static Box boxFrom(BlockPos a, Direction f, int w, int h, int d) {
        return Box.fromCorner(a, f, w, h, d);
    }

    public static Box boxFromForTest(BlockPos a, Direction f, int w, int h, int d) {
        return boxFrom(a, f, w, h, d);
    }

    /** The lower front right corner of a box seen from `f`. */
    public static BlockPos anchorOf(Box b, Direction f) {
        return b.corner(f);
    }

    public static String sizeText() {
        if (selection == null) return "";
        int[] d = relDims(selection, facing);
        return "Selection " + d[0] + " wide × " + d[1] + " high × " + d[2] + " deep";
    }

    public static void setSelection(Box b) {
        selection = b;
        noteDim();
        onChange.run();
    }

    /** Remembers the dimension you're in as the selection's (it's always set where you are). */
    static void noteDim() {
        var level = Minecraft.getInstance().level;
        selectionDim = selection == null || level == null ? null : level.dimension().location().toString();
    }

    /**
     * Flies back to the selection: a few blocks out from its front (the side you faced it from),
     * a little above, looking at its middle, so the whole box is in view. Works from another
     * dimension too. Returns false with no selection.
     */
    public static boolean flyToSelection() {
        Box s = selection;
        if (s == null || selectionDim == null) return false;
        double cx = s.x() + s.sx() / 2.0, cy = s.y() + s.sy() / 2.0, cz = s.z() + s.sz() / 2.0;
        boolean alongX = facing.getAxis() == Direction.Axis.X;
        double depth = alongX ? s.sx() : s.sz(), width = alongX ? s.sz() : s.sx();
        double back = Math.max(3, Math.ceil(Math.max(width, s.sy()) * 0.8));
        double px = cx - facing.getStepX() * (depth / 2 + back), pz = cz - facing.getStepZ() * (depth / 2 + back);
        double py = s.y() + Math.max(1, s.sy() * 0.5 + back * 0.35);
        int bx = (int) Math.floor(px), by = (int) Math.floor(py), bz = (int) Math.floor(pz);
        double ex = bx + 0.5, ey = by + 1.62, ez = bz + 0.5; // where your eyes will be
        double dx = cx - ex, dy = cy - ey, dz = cz - ez;
        float yaw = (float) Math.toDegrees(Math.atan2(dz, dx)) - 90f;
        float pitch = (float) -Math.toDegrees(Math.atan2(dy, Math.hypot(dx, dz)));
        CompoundTag t = new CompoundTag();
        t.putString("dim", selectionDim);
        t.putInt("x", bx);
        t.putInt("y", by);
        t.putInt("z", bz);
        t.putFloat("yaw", yaw);
        t.putFloat("pitch", pitch);
        t.putString("title", "your selection");
        send("teleport", t);
        return true;
    }

    /** Sends an action for the current selection. */
    public static void send(String op, CompoundTag args) {
        if (selection != null && !args.contains("sel")) args.put("sel", selection.save());
        args.putInt("facing", facing.get2DDataValue());
        busy = true;
        PacketDistributor.sendToServer(new Network.EditRequest(op, args));
        onChange.run();
    }

    public static void send(String op) {
        send(op, new CompoundTag());
    }

    /** Pastes at the selection's corner, turned and flipped as set in the panel. */
    public static void paste() {
        CompoundTag t = new CompoundTag();
        t.putInt("turns", pasteTurns);
        t.putBoolean("flipX", pasteFlipX);
        t.putBoolean("flipZ", pasteFlipZ);
        t.putBoolean("skipAir", pasteSkipAir);
        send("paste", t);
    }

    static void onResult(Network.EditResult r) {
        busy = false;
        CompoundTag info = r.info();
        if (info.contains("clip")) {
            clipSize = info.getCompound("clip").getIntArray("size");
            clipCount = info.getCompound("clip").getInt("count");
        } else {
            clipSize = null;
        }
        undoLabel = info.contains("undo") ? info.getString("undo") : null;
        redoLabel = info.contains("redo") ? info.getString("redo") : null;
        if (info.contains("saved")) libSelected = info.getString("saved");
        if (info.getBoolean("library")) onLibraryChanged.run();
        if (info.contains("places")) {
            places = info.getList("places", net.minecraft.nbt.Tag.TAG_COMPOUND);
            onPlacesChanged.run();
        }
        Box moved = Box.load(info, "sel");
        if (moved != null) {
            // Keep the corner where it was when the box grows from it (a placement).
            selection = moved;
            noteDim();
        }
        if (!r.message().isEmpty()) {
            status = r.message();
            statusOk = r.ok();
            Minecraft mc = Minecraft.getInstance();
            if (!(mc.screen instanceof BuildScreen) && mc.player != null) {
                mc.player.displayClientMessage(Component.literal(r.message()), true);
            }
        }
        var next = afterResult;
        afterResult = null;
        if (next != null) next.accept(r);
        onChange.run();
    }

    /** The box Paste would fill (for the preview outline). */
    public static Box pastePreview() {
        if (selection == null || clipSize == null) return null;
        return placed(clipSize, pasteTurns);
    }

    /** Where something of `size` (turned `turns` × 90°) goes: starting at the selection's corner. */
    static Box placed(int[] size, int turns) {
        boolean swap = Math.floorMod(turns, 4) % 2 == 1;
        return selection.placeAtCorner(facing, swap ? size[2] : size[0], size[1], swap ? size[0] : size[2]);
    }

    /** Where Transform would put the blocks (for the preview outline). */
    public static Box transformPreview() {
        if (selection == null) return null;
        boolean swap = Math.floorMod(turns, 4) % 2 == 1;
        int nsx = swap ? selection.sz() : selection.sx(), nsz = swap ? selection.sx() : selection.sz();
        return new Box(selection.x() + (selection.sx() - nsx) / 2 + moveX, selection.y() + moveY,
                selection.z() + (selection.sz() - nsz) / 2 + moveZ, nsx, selection.sy(), nsz);
    }

    static void reset() {
        selection = null;
        selectionDim = null;
        clipSize = null;
        undoLabel = redoLabel = null;
        status = "";
        busy = false;
        afterResult = null;
        AiFill.cancel();
        places = null;
        outlined.clear();
        BlockOutlines.clear();
    }

    private ClientBuild() {}
}
