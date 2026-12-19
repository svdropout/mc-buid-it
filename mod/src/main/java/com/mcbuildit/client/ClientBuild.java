package com.mcbuildit.client;

import com.mcbuildit.Network;
import com.mcbuildit.edit.Box;
import net.minecraft.client.Minecraft;
import net.minecraft.core.BlockPos;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.network.chat.Component;
import net.neoforged.neoforge.network.PacketDistributor;

/** The Build tab's state on the client: the selection, tool settings, and the last server reply. */
public final class ClientBuild {
    public enum Section { SELECT, TRANSFORM, FILL }
    public enum FillKind { BLOCK, LAND, CLIPBOARD }

    public static final int[] DEFAULT_SIZE = {9, 7, 9};

    public static Box selection;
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

    /** Puts the box on top of the clicked block, centered (a new box gets the default size). */
    public static void placeOn(BlockPos hit) {
        int sx = selection != null ? selection.sx() : DEFAULT_SIZE[0];
        int sy = selection != null ? selection.sy() : DEFAULT_SIZE[1];
        int sz = selection != null ? selection.sz() : DEFAULT_SIZE[2];
        selection = new Box(hit.getX() - sx / 2, hit.getY() + 1, hit.getZ() - sz / 2, sx, sy, sz);
        onChange.run();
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
