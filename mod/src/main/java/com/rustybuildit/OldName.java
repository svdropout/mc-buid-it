package com.rustybuildit;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * Carries over what players saved while the mod was called MC Build It (up to 0.4.1, mod id
 * "mcbuildit"). Everything is copied once and the old files are left alone. Places found in a
 * world are carried over in places.Places, and old library backups in library.LibraryStore.
 */
public final class OldName {
    public static final String MOD_ID = "mcbuildit";
    public static final String BACKUP_FORMAT = "mc-buildit-library";
    private static Path folder;

    /** The player's folder, ~/.rustybuildit: API key, library and saved spots. */
    public static synchronized Path folder() {
        if (folder == null) {
            // Another home folder for dev runs, so they never touch the developer's own files.
            Path home = Path.of(System.getProperty("rustybuildit.home", System.getProperty("user.home")));
            folder = folder(home);
        }
        return folder;
    }

    /** The old ~/.mcbuildit. */
    public static Path oldFolder() {
        return folder().resolveSibling("." + MOD_ID);
    }

    /** Copies the old folder if there's no new one yet. If that fails, this session uses the old one. */
    public static Path folder(Path home) {
        Path now = home.resolve("." + RustyBuildIt.MOD_ID), old = home.resolve("." + MOD_ID);
        if (Files.exists(now) || !Files.isDirectory(old)) return now;
        Path tmp = null;
        try {
            tmp = Files.createTempDirectory(home, "." + RustyBuildIt.MOD_ID + "-"); // private on macOS/Linux
            for (String name : List.of("anthropic-key", "library", "spots")) {
                if (Files.exists(old.resolve(name))) copy(old.resolve(name), tmp.resolve(name));
            }
            Path key = tmp.resolve("anthropic-key");
            if (Files.exists(key) && key.getFileSystem().supportedFileAttributeViews().contains("posix")) {
                Files.setPosixFilePermissions(key, PosixFilePermissions.fromString("rw-------"));
            }
            Files.move(tmp, now, StandardCopyOption.ATOMIC_MOVE); // all of it, or nothing
            RustyBuildIt.LOG.info("Copied your library, spots and settings from {} to {}", old, now);
            return now;
        } catch (IOException | RuntimeException e) {
            RustyBuildIt.LOG.warn("Couldn't copy {} to {}; using the old folder for now", old, now, e);
            if (tmp != null) delete(tmp);
            return Files.exists(now) ? now : old;
        }
    }

    private static void copy(Path from, Path to) throws IOException {
        List<Path> all;
        try (var s = Files.walk(from)) {
            all = s.toList();
        }
        for (Path p : all) Files.copy(p, to.resolve(from.relativize(p).toString()), StandardCopyOption.COPY_ATTRIBUTES);
    }

    private static void delete(Path dir) {
        try (var s = Files.walk(dir)) {
            s.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        } catch (IOException ignored) {
        }
    }

    /** Settings: config/mcbuildit-client.toml. Call before the config is registered. */
    public static void copyConfig(Path configDir) {
        Path now = configDir.resolve(RustyBuildIt.MOD_ID + "-client.toml"), old = configDir.resolve(MOD_ID + "-client.toml");
        if (Files.exists(now) || !Files.exists(old)) return;
        try {
            Files.copy(old, now);
        } catch (IOException e) {
            RustyBuildIt.LOG.warn("Couldn't copy the old settings", e);
        }
    }

    /**
     * Key bindings: adds our keys to options.txt with what the old ones were set to. Call before
     * the game reads the mods' keys from it. The game drops the old lines when it next saves.
     */
    public static void copyKeys(Path options) {
        if (!Files.exists(options)) return;
        try {
            List<String> lines = Files.readAllLines(options, StandardCharsets.UTF_8);
            String now = "key_key." + RustyBuildIt.MOD_ID + ".", old = "key_key." + MOD_ID + ".";
            if (lines.stream().anyMatch(l -> l.startsWith(now))) return;
            List<String> out = new ArrayList<>(lines);
            for (String l : lines) if (l.startsWith(old)) out.add(now + l.substring(old.length()));
            if (out.size() == lines.size()) return;
            Path tmp = options.resolveSibling(options.getFileName() + "." + RustyBuildIt.MOD_ID);
            Files.write(tmp, out, StandardCharsets.UTF_8);
            Files.move(tmp, options, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            RustyBuildIt.LOG.warn("Couldn't copy the old key bindings", e);
        }
    }

    private OldName() {}
}
