package com.rustybuildit.ai;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The designer's system prompt. The build copies shared/prompts/designer-system.md
 * into the jar, so the mod and the website give Opus the same instructions.
 */
public final class DesignPrompt {
    static final String RESOURCE = "/rustybuildit/prompts/designer-system.md";

    /** Values the prompt file can use as {{NAME}}. */
    static final Map<String, Integer> CONSTANTS = Map.of(
            "MAX_OPS", Design.MAX_OPS,
            "MAX_SIDE", Design.MAX_SIDE,
            "MAX_HEIGHT", Design.MAX_HEIGHT,
            "MAX_BLOCKS", Design.MAX_BLOCKS,
            "STAIR_HEADROOM", Design.STAIR_HEADROOM);

    private static final Pattern COMMENT = Pattern.compile("<!--[\\s\\S]*?-->\\s*");
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{\\{\\s*([A-Z0-9_]+)\\s*}}");

    public static String system() throws IOException {
        return read(RESOURCE);
    }

    /** What's added to a request that changes the blocks already there. */
    public static String modify() {
        try {
            return read("/rustybuildit/prompts/modify-existing.md");
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    private static String read(String resource) throws IOException {
        try (InputStream in = DesignPrompt.class.getResourceAsStream(resource)) {
            if (in == null) throw new IOException("A designer prompt is missing from the mod.");
            return render(new String(in.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    /** Drops HTML comments and fills {{NAME}} placeholders (an unknown name is an error). */
    static String render(String template) throws IOException {
        String text = COMMENT.matcher(template).replaceAll("").trim();
        Matcher m = PLACEHOLDER.matcher(text);
        StringBuilder out = new StringBuilder();
        while (m.find()) {
            Integer v = CONSTANTS.get(m.group(1));
            if (v == null) throw new IOException("Unknown placeholder {{" + m.group(1) + "}} in the designer prompt.");
            m.appendReplacement(out, String.valueOf(v));
        }
        m.appendTail(out);
        return out.toString();
    }

    private DesignPrompt() {}
}
