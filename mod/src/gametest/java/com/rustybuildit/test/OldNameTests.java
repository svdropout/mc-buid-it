package com.rustybuildit.test;

import com.rustybuildit.OldName;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.places.Places;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Comparator;
import java.util.List;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

/** What players saved under the old name, MC Build It, is still there. */
@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class OldNameTests {
    private interface Body { void run(Path dir) throws Exception; }

    private static void inTemp(GameTestHelper h, Body body) throws Exception {
        Path root = Files.createTempDirectory("rustybuildit-oldname");
        try {
            body.run(root);
        } finally {
            try (var s = Files.walk(root)) {
                s.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
            }
        }
        h.succeed();
    }

    private static void same(GameTestHelper h, String what, Object got, Object want) {
        if (!want.equals(got)) h.fail(what + " is " + got + ", wanted " + want);
    }

    @GameTest(template = "empty")
    public static void oldFolderIsCopiedOnce(GameTestHelper h) throws Exception {
        inTemp(h, home -> {
            Path old = home.resolve(".mcbuildit"), item = Path.of("library", "items", "a", "blocks.bin");
            Files.createDirectories(old.resolve(item).getParent());
            Files.createDirectories(old.resolve("spots"));
            Files.writeString(old.resolve("anthropic-key"), "test-value");
            Files.setPosixFilePermissions(old.resolve("anthropic-key"), PosixFilePermissions.fromString("rw-r--r--"));
            Files.write(old.resolve(item), new byte[] {1, 2, 3});
            Files.writeString(old.resolve("spots/sp-x.json"), "{}");

            Path now = OldName.folder(home);
            same(h, "folder", now, home.resolve(".rustybuildit"));
            same(h, "key", Files.readString(now.resolve("anthropic-key")), "test-value");
            same(h, "item size", Files.size(now.resolve(item)), 3L);
            same(h, "spots", Files.exists(now.resolve("spots/sp-x.json")), true);
            same(h, "folder mode", PosixFilePermissions.toString(Files.getPosixFilePermissions(now)), "rwx------");
            same(h, "key mode", PosixFilePermissions.toString(Files.getPosixFilePermissions(now.resolve("anthropic-key"))), "rw-------");
            same(h, "old key", Files.readString(old.resolve("anthropic-key")), "test-value");

            Files.delete(now.resolve("anthropic-key"));
            OldName.folder(home);
            same(h, "key copied again", Files.exists(now.resolve("anthropic-key")), false);
            try (var s = Files.list(home)) {
                same(h, "folders", s.count(), 2L);
            }
        });
    }

    @GameTest(template = "empty")
    public static void newPlayersGetNoOldFolder(GameTestHelper h) throws Exception {
        inTemp(h, home -> {
            same(h, "folder", OldName.folder(home), home.resolve(".rustybuildit"));
            try (var s = Files.list(home)) {
                same(h, "folders", s.count(), 0L);
            }
        });
    }

    @GameTest(template = "empty")
    public static void oldSettingsAndKeysAreKept(GameTestHelper h) throws Exception {
        inTemp(h, dir -> {
            Files.writeString(dir.resolve("mcbuildit-client.toml"), "showInfo = false\n");
            OldName.copyConfig(dir);
            Path config = dir.resolve("rustybuildit-client.toml");
            same(h, "config", Files.readString(config), "showInfo = false\n");
            Files.writeString(config, "showInfo = true\n");
            OldName.copyConfig(dir);
            same(h, "changed config", Files.readString(config), "showInfo = true\n");

            Path options = dir.resolve("options.txt");
            Files.writeString(options, "fov:0.0\nkey_key.mcbuildit.open:key.keyboard.k:ALT\n");
            OldName.copyKeys(options);
            List<String> want = List.of("fov:0.0", "key_key.mcbuildit.open:key.keyboard.k:ALT", "key_key.rustybuildit.open:key.keyboard.k:ALT");
            same(h, "options", Files.readAllLines(options), want);
            OldName.copyKeys(options);
            same(h, "options again", Files.readAllLines(options), want);
        });
    }

    @GameTest(template = "empty")
    public static void oldPlacesAreKept(GameTestHelper h) {
        same(h, "places", Places.carriesOverOldData(h.getLevel()), true);
        h.succeed();
    }
}
