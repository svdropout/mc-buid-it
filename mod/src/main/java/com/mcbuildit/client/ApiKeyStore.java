package com.mcbuildit.client;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;

/**
 * The player's own Anthropic API key. MC Build It never ships a key.
 *
 * <p>The key is saved in the player's home folder (~/.mcbuildit/anthropic-key), not in the game
 * instance: launchers like CurseForge include the instance's config folder when a modpack is
 * exported, which would hand the key to everyone who downloads the pack. The file is readable
 * only by the user (on macOS/Linux). If no key is saved, the ANTHROPIC_API_KEY environment
 * variable is used. The key is never logged and never sent anywhere except api.anthropic.com.
 */
public final class ApiKeyStore {
    public enum Source { SAVED, ENVIRONMENT, NONE }

    private static final Path FILE = Path.of(System.getProperty("user.home"), ".mcbuildit", "anthropic-key");
    private static String cached;
    private static boolean loaded;

    public static synchronized String get() {
        if (!loaded) {
            cached = readFile();
            loaded = true;
        }
        if (cached != null) return cached;
        String env = System.getenv("ANTHROPIC_API_KEY");
        return env == null || env.isBlank() ? null : env.trim();
    }

    public static synchronized Source source() {
        get();
        if (cached != null) return Source.SAVED;
        return get() != null ? Source.ENVIRONMENT : Source.NONE;
    }

    /** "sk-ant-…abcd": enough to recognise the key without showing it. */
    public static String masked() {
        String k = get();
        if (k == null) return "";
        String head = k.startsWith("sk-ant-") ? "sk-ant-" : "";
        return head + "…" + (k.length() > 4 ? k.substring(k.length() - 4) : "");
    }

    public static synchronized void save(String key) throws IOException {
        String k = key.trim();
        Files.createDirectories(FILE.getParent());
        Files.writeString(FILE, k, StandardCharsets.UTF_8);
        try {
            Files.setPosixFilePermissions(FILE.getParent(), PosixFilePermissions.fromString("rwx------"));
            Files.setPosixFilePermissions(FILE, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException ignored) {
            // Windows: the file is in the user's own profile folder.
        }
        cached = k;
        loaded = true;
    }

    public static synchronized void remove() throws IOException {
        Files.deleteIfExists(FILE);
        cached = null;
        loaded = true;
    }

    public static Path location() {
        return FILE;
    }

    private static String readFile() {
        try {
            if (!Files.isRegularFile(FILE)) return null;
            String k = Files.readString(FILE, StandardCharsets.UTF_8).trim();
            return k.isEmpty() ? null : k;
        } catch (IOException e) {
            return null;
        }
    }

    private ApiKeyStore() {}
}
