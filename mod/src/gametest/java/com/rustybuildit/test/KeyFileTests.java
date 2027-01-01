package com.rustybuildit.test;

import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.client.ApiKeyStore;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Comparator;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class KeyFileTests {

    /** Saving makes a private folder and file, replaces a too-open old file, and leaves no temp files. */
    @GameTest(template = "empty")
    public static void keyFileIsPrivate(GameTestHelper h) throws Exception {
        Path root = Files.createTempDirectory("rustybuildit-keytest");
        try {
            Path dir = root.resolve("nested").resolve(".rustybuildit");
            Path file = dir.resolve("anthropic-key");
            ApiKeyStore.save(file, "  test-value-one \n");
            if (!Files.readString(file).equals("test-value-one")) h.fail("saved " + Files.readString(file));
            check(h, dir, "rwx------");
            check(h, file, "rw-------");

            // An old file someone made readable to everyone is replaced by a private one.
            Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-r--r--"));
            Files.setPosixFilePermissions(dir, PosixFilePermissions.fromString("rwxr-xr-x"));
            ApiKeyStore.save(file, "test-value-two");
            if (!Files.readString(file).equals("test-value-two")) h.fail("second save " + Files.readString(file));
            check(h, dir, "rwx------");
            check(h, file, "rw-------");
            try (var s = Files.list(dir)) {
                long n = s.count();
                if (n != 1) h.fail("expected only the key file, found " + n + " files");
            }
        } finally {
            try (var s = Files.walk(root)) {
                s.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
            }
        }
        h.succeed();
    }

    private static void check(GameTestHelper h, Path p, String want) throws Exception {
        String got = PosixFilePermissions.toString(Files.getPosixFilePermissions(p));
        if (!got.equals(want)) h.fail(p.getFileName() + " is " + got + ", wanted " + want);
    }
}
