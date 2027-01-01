package com.rustybuildit.places;

/**
 * Which blocks the Blocks tab's Ores and Chests buttons outline, and the outline colours. The
 * website has the same rules (web/src/world/outline.ts); shared/tests/places.json checks both.
 */
public final class BlockKinds {
    /** By id, e.g. minecraft:iron_ore. */
    public static boolean isOre(String id) {
        return id.endsWith("_ore") || id.equals("minecraft:ancient_debris");
    }

    public static boolean isLoot(String id) {
        return id.endsWith("chest") || id.endsWith("barrel") || id.endsWith("shulker_box") || id.endsWith("spawner") || id.endsWith(":vault");
    }

    /** A block's own outline colour, or -1 to use its map colour. (Ores take stone's map colour.) */
    public static int ownColor(String path) {
        return path.contains("diamond") ? 0x4AEDD9 : path.contains("emerald") ? 0x17DD62 : path.contains("gold") ? 0xFCEE4B
                : path.contains("redstone") ? 0xFF2020 : path.contains("lapis") ? 0x3060FF : path.contains("copper") ? 0xE77C56
                : path.contains("iron") ? 0xD8AF93 : path.contains("coal") ? 0x808080 : path.contains("quartz") ? 0xFFFFFF
                : path.contains("ancient_debris") ? 0xA0705A : path.contains("spawner") ? 0xFF55FF
                : path.contains("chest") || path.contains("barrel") ? 0xFFAA00 : -1;
    }

    private BlockKinds() {}
}
