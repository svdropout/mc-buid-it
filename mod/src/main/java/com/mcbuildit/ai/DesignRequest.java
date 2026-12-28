package com.mcbuildit.ai;

import java.util.ArrayList;
import java.util.List;

/**
 * What Opus is told about a design: the player's words, optional reference pictures, and the
 * selected area (the website's DesignRequest). Sizes: w = x (west→east), d = z (north→south),
 * h = y. terrain has one value per column (row-major, z then x): the top ground block's y
 * relative to the area's bottom (-1 = just below it, >= h = buried).
 * existing: the blocks there now (ExistingBlocks) when Opus should modify them, or null to build new.
 */
public record DesignRequest(String prompt, List<Image> images, int w, int d, int h, int[] terrain,
                            List<String> ground, List<String> contents, String facing, String dimension, String existing) {

    /** A reference picture: base64 JPEG or PNG (no data: prefix). */
    public record Image(String mediaType, String data) {}

    /** Limits for reference pictures: how many, longest side sent, and the smaller copy kept in the library. */
    public static final int MAX_IMAGES = 3, MAX_EDGE = 1568, KEEP_EDGE = 768;
    public static final int MAX_CHARS = 5_000_000, KEEP_CHARS = 1_500_000, MAX_PROMPT = 4000;

    /** A problem that stops the request before anything is sent, or null. */
    public String problem() {
        if (prompt == null || prompt.isBlank()) return "Describe what to build.";
        if (prompt.length() > MAX_PROMPT) return "The request is too long. Keep it under 4,000 characters.";
        if (w < Design.MIN_SIDE || d < Design.MIN_SIDE || h < Design.MIN_SIDE) return "Make the selection at least 3×3×3 for AI.";
        if (w > Design.MAX_SIDE || d > Design.MAX_SIDE || h > Design.MAX_HEIGHT) {
            return "For AI, keep the selection within " + Design.MAX_SIDE + "×" + Design.MAX_SIDE + " and "
                    + Design.MAX_HEIGHT + " tall (it's " + w + "×" + d + ", " + h + " tall).";
        }
        if (terrain.length != w * d) return "Bad terrain data.";
        if (images.size() > MAX_IMAGES) return "Attach at most " + MAX_IMAGES + " reference images.";
        for (Image i : images) {
            if (!(i.mediaType().equals("image/jpeg") || i.mediaType().equals("image/png")) || i.data().length() > MAX_CHARS) {
                return "Reference images must be JPG or PNG pictures under about 3.5 MB each.";
            }
        }
        return null;
    }

    /** "Update existing blocks" (mod only): what's there, and how to change it instead of starting over. */
    private void modifyLines(List<String> lines) {
        lines.add("");
        lines.add("MODIFY WHAT IS ALREADY HERE. The player wants the existing build changed or added to, not replaced. "
                + "Where this differs from your general instructions, follow this:");
        lines.add("- Work out what the existing blocks are (walls, floors, roof, doors, windows, terrain) before planning changes.");
        lines.add("- Return operations only for blocks that change. Everything you don't touch stays exactly as it is, "
                + "so don't repeat existing blocks, and don't clear the area first.");
        lines.add("- Change only what the request calls for, and keep the rest. Line new parts up with the existing ones, and match "
                + "their materials and style unless the request says otherwise.");
        lines.add("- When you move, replace or remove something, also clear what's left of the old version.");
        lines.add("- Avoid hollow, clear and stairs operations that cut through parts that should stay (hollow empties its inside, "
                + "and stairs clear the space above each step).");
        lines.add("- Leave chests, barrels, signs and other blocks that hold things where they are unless asked: replacing one loses what's in it.");
        lines.add("- Blocks whose id doesn't start with minecraft: come from mods. They can stay, but you can't place them.");
        lines.add("- The title and description should say what you changed.");
        lines.add("");
        lines.add("Existing blocks, one line per block: its id, then every box it fills as x1,y1,z1..x2,y2,z2 (or x,y,z for one block), "
                + "in the same coordinates as your operations. Properties not shown have their default value. Any position not listed is air.");
        lines.add(existing);
    }

    /** The user message text (the website's describe(), plus modifyLines). */
    public String describe() {
        List<String> lines = new ArrayList<>();
        lines.add("Request: " + prompt);
        if (!images.isEmpty()) {
            lines.add("");
            lines.add(images.size() == 1
                    ? "The player attached a reference image (above). Use it to inform the design, as described in your instructions."
                    : "The player attached " + images.size() + " reference images (above, numbered). Use them together to inform the design, as described in your instructions.");
        }
        lines.add("");
        lines.add("Selected volume: width " + w + " (x), depth " + d + " (z), height " + h + " (y). Dimension: " + dimension + ".");
        lines.add("The selection is the whole box.");
        lines.add("It currently contains: " + (contents.isEmpty() ? "unknown" : String.join(", ", contents)) + ".");
        lines.add("Ground at the surface here is mostly: " + (ground.isEmpty() ? "unknown" : String.join(", ", ground)) + ".");
        String side = switch (facing) {
            case "north" -> "z = 0";
            case "south" -> "z = " + (d - 1);
            case "west" -> "x = 0";
            default -> "x = " + (w - 1);
        };
        lines.add("The player is looking at it from the " + facing + ", so put any entrance on the " + facing + " side (" + side + ").");
        if (existing != null) modifyLines(lines);
        lines.add("");
        if (existing != null) lines.add("In this grid, what's already built counts as ground: each number is the column's top solid block.");
        lines.add("Terrain grid (one row per z from north to south, one number per x from west to east):");
        for (int z = 0; z < d; z++) {
            StringBuilder row = new StringBuilder();
            for (int x = 0; x < w; x++) {
                if (x > 0) row.append(' ');
                row.append(terrain[z * w + x]);
            }
            lines.add(row.toString());
        }
        return String.join("\n", lines);
    }
}
