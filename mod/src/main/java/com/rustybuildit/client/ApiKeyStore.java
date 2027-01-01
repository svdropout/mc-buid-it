package com.rustybuildit.client;

import com.rustybuildit.OldName;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;

/**
 * The player's own Anthropic API key. Rusty Build It never ships a key.
 *
 * <p>The key is saved in the player's home folder (~/.rustybuildit/anthropic-key), not in the game
 * instance: launchers like CurseForge include the instance's config folder when a modpack is
 * exported, which would hand the key to everyone who downloads the pack. The file is readable
 * only by the user (on macOS/Linux). If no key is saved, the ANTHROPIC_API_KEY environment
 * variable is used. The key is never logged and never sent anywhere except api.anthropic.com.
 */
public final class ApiKeyStore {
    public enum Source { SAVED, ENVIRONMENT, NONE }

    private static final Path FILE = OldName.folder().resolve("anthropic-key");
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
        save(FILE, key);
        cached = key.trim();
        loaded = true;
    }

    /**
     * Writes the key so it is never readable by anyone else, not even for a moment: the folder
     * and a temporary file are created private (owner only) before the key goes in, and the
     * finished file then replaces the old one in one step.
     */
    public static void save(Path file, String key) throws IOException {
        Path dir = file.getParent();
        boolean posix = dir.getFileSystem().supportedFileAttributeViews().contains("posix");
        if (posix) {
            if (!Files.isDirectory(dir)) {
                Files.createDirectories(dir, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
            }
            Files.setPosixFilePermissions(dir, PosixFilePermissions.fromString("rwx------"));
        } else {
            // Windows: the folder is in the user's own profile, which only they can open.
            Files.createDirectories(dir);
        }
        Path tmp = posix
                ? Files.createTempFile(dir, ".anthropic-key", ".tmp",
                        PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))
                : Files.createTempFile(dir, ".anthropic-key", ".tmp");
        try {
            Files.writeString(tmp, key.trim(), StandardCharsets.UTF_8);
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    public static synchronized void remove() throws IOException {
        Files.deleteIfExists(FILE);
        Files.deleteIfExists(OldName.oldFolder().resolve("anthropic-key")); // the copy from before the rename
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
