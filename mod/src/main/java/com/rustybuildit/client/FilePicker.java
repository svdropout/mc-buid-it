package com.rustybuildit.client;

import com.rustybuildit.RustyBuildIt;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import org.lwjgl.PointerBuffer;
import org.lwjgl.system.MemoryStack;
import org.lwjgl.util.tinyfd.TinyFileDialogs;

/** The computer's own Open dialog (through LWJGL's TinyFileDialogs, which Minecraft includes). */
final class FilePicker {
    private static volatile boolean open;

    private FilePicker() {}

    static boolean isOpen() {
        return open;
    }

    /**
     * Asks for one or more files with these endings (e.g. "*.zip"), without freezing the game.
     * `done` runs on the game's thread: an empty list if cancelled, null if no dialog could open.
     */
    static void pick(String title, String kinds, String[] patterns, Consumer<List<Path>> done) {
        if (open) return;
        open = true;
        Thread t = new Thread(() -> {
            List<Path> got;
            try (MemoryStack stack = MemoryStack.stackPush()) {
                PointerBuffer filter = stack.mallocPointer(patterns.length);
                for (String p : patterns) filter.put(stack.UTF8(p));
                filter.flip();
                String r = TinyFileDialogs.tinyfd_openFileDialog(title, null, filter, kinds, true);
                got = r == null || r.isEmpty() ? List.of() : Arrays.stream(r.split("\\|")).map(Path::of).toList();
            } catch (Throwable e) { // also a missing native library
                RustyBuildIt.LOG.warn("Could not open a file dialog", e);
                got = null;
            }
            List<Path> files = got;
            open = false;
            Minecraft.getInstance().execute(() -> done.accept(files));
        }, "Rusty Build It file picker");
        t.setDaemon(true);
        t.start();
    }
}
