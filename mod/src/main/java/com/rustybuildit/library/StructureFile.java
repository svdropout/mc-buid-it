package com.rustybuildit.library;

import com.rustybuildit.edit.Box;
import com.rustybuildit.edit.Clip;
import com.mojang.datafixers.DataFixer;
import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.IntTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.util.datafix.DataFixTypes;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.entity.BlockEntityType;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Minecraft's own structure files (.nbt): what structure blocks save, /place template loads, and
 * many build sites and mods use. Blocks, block states and block entity data (chest contents, sign
 * text) go both ways. Positions a file doesn't list, and structure voids, are gaps in the Clip:
 * placing leaves those blocks as they are. Entities (item frames, mobs...) aren't kept, because
 * the Library only holds blocks.
 */
public final class StructureFile {
    private static final long MAX_NBT = 512L * 1024 * 1024, MAX_FILE = 64L * 1024 * 1024;

    private StructureFile() {}

    /** What a file held: the blocks, block ids this game doesn't have (now air), and entities left out. */
    public record Loaded(Clip clip, List<String> unknown, int entities) {}

    /** Reads a structure file, updating one saved by an older Minecraft version. */
    public static Loaded read(Path file, DataFixer fixer) throws IOException {
        if (Files.size(file) > MAX_FILE) throw new IOException("That .nbt file is too big.");
        CompoundTag root;
        try {
            root = parse(Files.readAllBytes(file));
        } catch (IOException | RuntimeException e) {
            throw new IOException("That file isn't a readable .nbt file.");
        }
        if (!root.contains("size", Tag.TAG_LIST) || !root.contains("blocks", Tag.TAG_LIST)
                || !(root.contains("palette", Tag.TAG_LIST) || root.contains("palettes", Tag.TAG_LIST))) {
            throw new IOException("That .nbt file isn't a Minecraft structure (it has no block list).");
        }
        try {
            // Files with no version are from before 1.9.3 (what Minecraft itself assumes).
            return load(DataFixTypes.STRUCTURE.updateToCurrentVersion(fixer, root, NbtUtils.getDataVersion(root, 500)));
        } catch (RuntimeException e) {
            throw new IOException("That structure file is damaged.");
        }
    }

    private static CompoundTag parse(byte[] b) throws IOException {
        ByteArrayInputStream in = new ByteArrayInputStream(b);
        boolean gzip = b.length > 2 && (b[0] & 0xFF) == 0x1F && (b[1] & 0xFF) == 0x8B;
        // Minecraft compresses these files; some tools don't.
        return gzip ? NbtIo.readCompressed(in, NbtAccounter.create(MAX_NBT))
                : NbtIo.read(new DataInputStream(in), NbtAccounter.create(MAX_NBT));
    }

    private static Loaded load(CompoundTag root) throws IOException {
        ListTag size = root.getList("size", Tag.TAG_INT);
        int sx = size.getInt(0), sy = size.getInt(1), sz = size.getInt(2);
        if (sx < 1 || sy < 1 || sz < 1) throw new IOException("That structure is empty.");
        checkSize(sx, sy, sz);
        // Some of the game's own files have several palettes (random variants): the first is used.
        ListTag pal = root.contains("palettes", Tag.TAG_LIST)
                ? root.getList("palettes", Tag.TAG_LIST).getList(0) : root.getList("palette", Tag.TAG_COMPOUND);
        BlockState[] palette = new BlockState[pal.size()];
        List<String> unknown = new ArrayList<>();
        for (int i = 0; i < palette.length; i++) {
            CompoundTag t = pal.getCompound(i);
            String name = t.getString("Name");
            ResourceLocation id = ResourceLocation.tryParse(name);
            if (id == null || !BuiltInRegistries.BLOCK.containsKey(id)) {
                if (!unknown.contains(name)) unknown.add(name);
                palette[i] = Blocks.AIR.defaultBlockState();
            } else {
                BlockState s = NbtUtils.readBlockState(BuiltInRegistries.BLOCK.asLookup(), t);
                palette[i] = s.is(Blocks.STRUCTURE_VOID) ? null : s;
            }
        }
        BlockState[] states = new BlockState[sx * sy * sz];
        Map<Integer, CompoundTag> bes = new HashMap<>();
        for (Tag el : root.getList("blocks", Tag.TAG_COMPOUND)) {
            CompoundTag b = (CompoundTag) el;
            ListTag pos = b.getList("pos", Tag.TAG_INT);
            int x = pos.getInt(0), y = pos.getInt(1), z = pos.getInt(2), p = b.getInt("state");
            if (pos.size() != 3 || x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz || p < 0 || p >= palette.length) {
                throw new IOException("That structure file is damaged.");
            }
            int i = (y * sz + z) * sx + x;
            states[i] = palette[p];
            if (states[i] != null && states[i].hasBlockEntity() && b.contains("nbt", Tag.TAG_COMPOUND)) {
                CompoundTag t = b.getCompound("nbt").copy();
                for (String k : new String[] {"id", "x", "y", "z"}) t.remove(k); // the Library's own form
                bes.put(i, t);
            }
        }
        Clip clip = new Clip(sx, sy, sz, states, bes);
        if (clip.count() == 0) {
            throw new IOException(unknown.isEmpty() ? "That structure has no blocks in it."
                    : "This game has none of that structure's blocks (e.g. " + unknown.get(0) + ").");
        }
        return new Loaded(clip, unknown, root.getList("entities", Tag.TAG_COMPOUND).size());
    }

    /** Writes a clip as a structure file for this Minecraft version. */
    public static void write(Clip c, Path file) throws IOException {
        checkSize(c.sx, c.sy, c.sz);
        CompoundTag root = NbtUtils.addCurrentDataVersion(new CompoundTag());
        root.put("size", ints(c.sx, c.sy, c.sz));
        root.put("entities", new ListTag());
        Map<BlockState, Integer> lookup = new LinkedHashMap<>();
        ListTag blocks = new ListTag();
        int i = 0;
        for (int y = 0; y < c.sy; y++) for (int z = 0; z < c.sz; z++) for (int x = 0; x < c.sx; x++, i++) {
            BlockState s = c.state(i);
            if (s == null) continue; // a gap: not listed
            Integer p = lookup.get(s);
            if (p == null) {
                p = lookup.size();
                lookup.put(s, p);
            }
            CompoundTag b = new CompoundTag();
            b.put("pos", ints(x, y, z));
            b.putInt("state", p);
            CompoundTag t = c.blockEntities().get(i);
            if (t != null) {
                t = t.copy();
                String id = blockEntityId(s);
                if (id != null) t.putString("id", id);
                b.put("nbt", t);
            }
            blocks.add(b);
        }
        ListTag palette = new ListTag();
        for (BlockState s : lookup.keySet()) palette.add(NbtUtils.writeBlockState(s));
        root.put("palette", palette);
        root.put("blocks", blocks);
        NbtIo.writeCompressed(root, file);
    }

    /** The id Minecraft writes with a block entity, which later versions need to update it. */
    private static String blockEntityId(BlockState s) {
        try {
            BlockEntity be = s.getBlock() instanceof EntityBlock e ? e.newBlockEntity(BlockPos.ZERO, s) : null;
            ResourceLocation id = be == null ? null : BlockEntityType.getKey(be.getType());
            return id == null ? null : id.toString();
        } catch (RuntimeException e) {
            return null; // a mod's block that needs a world: it still loads without the id
        }
    }

    /** The same limits as placing, so everything imported can be placed. */
    private static void checkSize(int sx, int sy, int sz) throws IOException {
        if (sx > Box.MAX_SIDE || sy > Box.MAX_SIDE || sz > Box.MAX_SIDE || (long) sx * sy * sz > Box.MAX_VOLUME) {
            throw new IOException("That build is too big (" + sx + " × " + sy + " × " + sz + "; the limit is "
                    + Box.MAX_SIDE + " per side and " + String.format("%,d", Box.MAX_VOLUME) + " blocks).");
        }
    }

    private static ListTag ints(int... v) {
        ListTag l = new ListTag();
        for (int n : v) l.add(IntTag.valueOf(n));
        return l;
    }
}
