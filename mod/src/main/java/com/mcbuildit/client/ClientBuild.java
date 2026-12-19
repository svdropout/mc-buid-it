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
    public enum FillKind { BLOCK, LAND, CLIPBOARD }

    /** Default width, height, depth of a new selection. */
    public static final int[] DEFAULT_SIZE = {9, 7, 9};

    public static Box selection;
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
    public static boolean landMatch = true, landOnlyEmpty = true;

    // Transform
    public static int moveX, moveY, moveZ, turns;
    public static boolean flipX, flipZ, duplicate, transformSkipAir;

    // Fill → Clipboard
    public static int pasteTurns;
    public static boolean pasteFlipX, pasteFlipZ, pasteSkipAir = true;

    // From the server
    public static int[] clipSize; // null = empty clipboard
    public static int clipCount;
    public static String undoLabel, redoLabel;
    public static String status = "";
    public static boolean statusOk = true;
    public static boolean busy;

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

    /** Width (to the left), height, depth (away) of a box seen from `f`. */
    static int[] relDims(Box b, Direction f) {
        return f.getAxis() == Direction.Axis.Z ? new int[] {b.sx(), b.sy(), b.sz()} : new int[] {b.sz(), b.sy(), b.sx()};
    }

    static Box boxFrom(BlockPos a, Direction f, int w, int h, int d) {
        Direction left = f.getCounterClockWise();
        int wx = left.getStepX() * (w - 1), wz = left.getStepZ() * (w - 1);
        int dx = f.getStepX() * (d - 1), dz = f.getStepZ() * (d - 1);
        int x0 = a.getX() + Math.min(0, wx) + Math.min(0, dx), x1 = a.getX() + Math.max(0, wx) + Math.max(0, dx);
        int z0 = a.getZ() + Math.min(0, wz) + Math.min(0, dz), z1 = a.getZ() + Math.max(0, wz) + Math.max(0, dz);
        return new Box(x0, a.getY(), z0, x1 - x0 + 1, h, z1 - z0 + 1);
    }

    public static Box boxFromForTest(BlockPos a, Direction f, int w, int h, int d) {
        return boxFrom(a, f, w, h, d);
    }

    /** The lower front right corner of a box seen from `f`. */
    public static BlockPos anchorOf(Box b, Direction f) {
        Direction left = f.getCounterClockWise();
        int sx = left.getStepX() + f.getStepX(), sz = left.getStepZ() + f.getStepZ();
        int x = sx > 0 ? b.x() : b.x() + b.sx() - 1;
        int z = sz > 0 ? b.z() : b.z() + b.sz() - 1;
        return new BlockPos(x, b.y(), z);
    }

    public static String sizeText() {
        if (selection == null) return "";
        int[] d = relDims(selection, facing);
        return "Selection " + d[0] + " wide × " + d[1] + " high × " + d[2] + " deep";
    }

    public static void setSelection(Box b) {
        selection = b;
        onChange.run();
    }

    /** Sends an action for the current selection. */
    public static void send(String op, CompoundTag args) {
        if (selection != null) args.put("sel", selection.save());
        busy = true;
        PacketDistributor.sendToServer(new Network.EditRequest(op, args));
        onChange.run();
    }

    public static void send(String op) {
        send(op, new CompoundTag());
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
        Box moved = Box.load(info, "sel");
        if (moved != null) {
            selection = moved;
            moveX = moveY = moveZ = 0;
        }
        if (!r.message().isEmpty()) {
            status = r.message();
            statusOk = r.ok();
            Minecraft mc = Minecraft.getInstance();
            if (!(mc.screen instanceof BuildScreen) && mc.player != null) {
                mc.player.displayClientMessage(Component.literal(r.message()), true);
            }
        }
        onChange.run();
    }

    /** The box a Fill → Clipboard placement would fill (for the preview outline). */
    public static Box pastePreview() {
        if (selection == null || clipSize == null) return null;
        boolean swap = Math.floorMod(pasteTurns, 4) % 2 == 1;
        return new Box(selection.x(), selection.y(), selection.z(),
                swap ? clipSize[2] : clipSize[0], clipSize[1], swap ? clipSize[0] : clipSize[2]);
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
        clipSize = null;
        undoLabel = redoLabel = null;
        status = "";
        busy = false;
    }

    private ClientBuild() {}
}
