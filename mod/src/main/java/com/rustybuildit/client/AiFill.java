package com.rustybuildit.client;

import com.google.gson.JsonObject;
import com.rustybuildit.ai.Design;
import com.rustybuildit.ai.DesignPrompt;
import com.rustybuildit.ai.DesignRequest;
import com.rustybuildit.ClientConfig;
import com.rustybuildit.ai.OpusDesigner;
import com.rustybuildit.edit.Box;
import com.rustybuildit.edit.EditService;
import com.rustybuildit.library.LibraryStore;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CancellationException;
import java.util.regex.Pattern;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Fill → AI: Opus designs something inside the selection (the website's designAndBuild). The
 * request goes straight from this computer to the Anthropic API with the player's own key; the
 * design is then built on the server as one edit ("AI: title", undoable) and saved to the
 * Library with its plan.
 */
public final class AiFill {
    public static String prompt = "";
    static final List<RefImages.Ref> images = new ArrayList<>();

    /** Status shown under the AI controls (the progress line while a design runs). */
    static String status = "";
    static boolean statusOk = true;

    private static volatile OpusDesigner running;
    private static long started;
    private static boolean building; // waiting for the server to build it
    /** The undo label of the last design built here, for Retry. */
    private static String lastLabel;
    private static String lastPrompt;
    private static boolean lastModify;
    /** "Update existing blocks": Opus sees what's in the selection and changes it, instead of building new. */
    public static boolean modify;

    /** Something to run with a design instead of calling Opus (the dev self-test). */
    public static java.util.function.Function<DesignRequest, OpusDesigner.Result> fake;

    public static boolean busy() {
        return running != null || building;
    }

    static boolean canRetry() {
        return lastPrompt != null;
    }

    /** The progress line, updated every second while Opus works. */
    static String progress() {
        OpusDesigner d = running;
        if (d == null) return status;
        long s = (System.currentTimeMillis() - started) / 1000;
        return d.writing ? "Writing the build plan… " + String.format("%,d", d.chars) + " characters, " + s + "s"
                : "AI is designing… " + s + "s";
    }

    public static void start(boolean retry) {
        if (busy()) return;
        Box sel = ClientBuild.selection;
        String text = retry && lastPrompt != null ? lastPrompt : prompt.trim();
        boolean change = retry && lastPrompt != null ? lastModify : modify;
        if (sel == null) { fail("Select a region first. AI designs inside it."); return; }
        if (text.isEmpty()) { fail(change ? "Describe what to change." : "Describe what to build."); return; }
        if (fake == null && ApiKeyStore.get() == null) { fail("Add your Anthropic API key first, in Settings (below)."); return; }
        if (retry && lastLabel != null && lastLabel.equals(ClientBuild.undoLabel)) {
            // Take the last design away first, so Opus sees the area as it was.
            building = true;
            status = "Undoing the last design…";
            ClientBuild.afterResult = r -> {
                building = false;
                if (r.ok()) look(sel, text, true, change);
                else fail(r.message());
            };
            ClientBuild.send("undo");
            return;
        }
        if (change) look(sel, text, retry, true);
        else begin(sel, text, retry, null);
    }

    /**
     * Asks the server what's in the selection (when modifying). After an undo this also makes
     * sure the blocks it put back have arrived here before begin() looks at the terrain.
     */
    private static void look(Box sel, String text, boolean retry, boolean change) {
        building = true;
        status = "Looking at the selection…";
        ClientBuild.afterResult = r -> {
            building = false;
            if (!r.ok()) { fail(r.message()); return; }
            begin(sel, text, retry, change ? new String(r.info().getByteArray("existing"), java.nio.charset.StandardCharsets.UTF_8) : null);
        };
        CompoundTag a = new CompoundTag();
        a.put("sel", sel.save());
        a.putBoolean("modify", change);
        ClientBuild.send("ai_look", a);
    }

    /** `existing`: the blocks to modify, or null to build something new. */
    private static void begin(Box sel, String text, boolean retry, String existing) {
        Minecraft mc = Minecraft.getInstance();
        DesignRequest req;
        try {
            req = request(mc, sel, retry ? text + "\n\n(Make a different design from last time.)" : text, existing);
        } catch (RuntimeException e) {
            fail("Couldn't look at the selection: " + e.getMessage());
            return;
        }
        String problem = req.problem();
        if (problem != null) { fail(problem); return; }
        String system;
        try {
            system = DesignPrompt.system();
        } catch (java.io.IOException e) {
            fail(e.getMessage());
            return;
        }
        List<RefImages.Ref> refs = List.copyOf(images);
        OpusDesigner d = new OpusDesigner().limits(ClientConfig.AI_EFFORT.get(), ClientConfig.AI_MAX_TOKENS.get());
        running = d;
        started = System.currentTimeMillis();
        status = "";
        statusOk = true;
        String key = ApiKeyStore.get();
        Thread t = new Thread(() -> {
            try {
                OpusDesigner.Result r = fake != null ? fake.apply(req) : d.design(key, system, req);
                mc.execute(() -> { if (running == d) { running = null; build(sel, text, refs, r, existing != null); } });
            } catch (OpusDesigner.Failure e) {
                mc.execute(() -> { if (running == d) { running = null; fail(e.getMessage()); } });
            } catch (CancellationException e) {
                mc.execute(() -> { if (running == d) running = null; });
            } catch (RuntimeException e) {
                mc.execute(() -> { if (running == d) { running = null; fail("Something went wrong: " + e); } });
            }
        }, "Rusty Build It AI");
        t.setDaemon(true);
        t.start();
        ClientBuild.onChange.run();
    }

    /** Stops a design in progress (nothing is built). */
    static void cancel() {
        OpusDesigner d = running;
        running = null;
        if (d != null) {
            d.cancel();
            status = "Cancelled.";
            statusOk = true;
        }
    }

    private static void build(Box sel, String text, List<RefImages.Ref> refs, OpusDesigner.Result r, boolean change) {
        Design design = r.design();
        if (design.operations().isEmpty()) { fail("AI returned an empty design. Try again or reword the request."); return; }
        CompoundTag args = new CompoundTag();
        args.put("sel", sel.save());
        args.put("design", design.toTag());
        args.putBoolean("modify", change);
        building = true;
        status = "Placing blocks…";
        ClientBuild.afterResult = res -> {
            building = false;
            if (!res.ok()) { fail(res.message()); return; }
            lastLabel = "AI: " + design.title();
            lastPrompt = text;
            lastModify = change;
            String done = design.title() + " — " + design.description() + "\n" + design.operations().size() + " operations, "
                    + String.format("%,d", res.info().getInt("ai_changed")) + " blocks · " + String.format("%,d", r.inputTokens()) + " in / "
                    + String.format("%,d", r.outputTokens()) + " out tokens";
            statusOk = true;
            if (!change) {
                status = done + save(sel, text, refs, r);
                return;
            }
            // The design holds only the changes, so the Library gets the whole modified build,
            // read by the server (chest contents and signs included).
            status = done;
            ClientBuild.afterResult = kept -> {
                status = done + (kept.ok() ? " · saved to the Library as \"" + design.title() + "\""
                        : " · couldn't save it to the Library: " + kept.message());
            };
            CompoundTag lib = new CompoundTag();
            lib.put("sel", sel.save());
            lib.putString("name", design.title());
            ClientBuild.send("lib_save", lib);
        };
        ClientBuild.send("ai_build", args);
    }

    /** Keeps the design in the library with what was asked for and the plan Opus wrote. */
    private static String save(Box sel, String text, List<RefImages.Ref> refs, OpusDesigner.Result r) {
        Minecraft mc = Minecraft.getInstance();
        try {
            ClientLevel level = mc.level;
            Design.Rendered rendered = r.design().render(sel.sx(), sel.sy(), sel.sz(), s -> EditService.lookupBlock(level, s));
            List<DesignRequest.Image> kept = new ArrayList<>();
            for (RefImages.Ref i : refs) kept.add(i.keep());
            JsonObject plan = r.design().plan(text, r.model(), System.currentTimeMillis(), sel.sx(), sel.sy(), sel.sz(), kept);
            JsonObject source = new JsonObject();
            var server = mc.getSingleplayerServer();
            source.addProperty("world", server != null ? server.getWorldData().getLevelName() : "");
            source.addProperty("dim", level.dimension().location().toString());
            source.addProperty("x", sel.x());
            source.addProperty("y", sel.y());
            source.addProperty("z", sel.z());
            LibraryStore.Item item = LibraryStore.get().save(r.design().title(), rendered.clip(), source, plan);
            ClientBuild.libSelected = item.id();
            ClientBuild.onLibraryChanged.run();
            return " · saved to the Library as \"" + item.name() + "\"";
        } catch (Exception e) {
            com.rustybuildit.RustyBuildIt.LOG.warn("Couldn't save the design to the library", e);
            return " · couldn't save it to the Library: " + e.getMessage();
        }
    }

    private static void fail(String message) {
        status = message;
        statusOk = false;
        ClientBuild.onChange.run();
    }

    // ---- reference pictures ----

    public static void addImages(List<Path> files) {
        if (busy()) { fail("Wait for the current design to finish before changing the pictures."); return; }
        List<String> problems = new ArrayList<>();
        int room = DesignRequest.MAX_IMAGES - images.size();
        int skipped = 0;
        for (Path f : files) {
            if (room <= 0) { skipped++; continue; }
            try {
                images.add(RefImages.load(f));
                room--;
            } catch (Exception e) {
                problems.add(e.getMessage());
            }
        }
        if (skipped > 0) problems.add(0, "AI takes up to " + DesignRequest.MAX_IMAGES + " pictures, so "
                + (skipped == 1 ? "one was" : skipped + " were") + " left out.");
        status = String.join(" ", problems);
        statusOk = problems.isEmpty();
        ClientBuild.onChange.run();
    }

    /** Reference pictures attached, as "name media-type" (for the self-test). */
    public static List<String> imageInfo() {
        List<String> out = new ArrayList<>();
        for (RefImages.Ref r : images) out.add(r.name() + " " + r.send().mediaType() + " " + r.keep().mediaType());
        return out;
    }

    static void clearImages() {
        images.clear();
        status = "";
        ClientBuild.onChange.run();
    }

    // ---- looking at the selection ----

    private static final Pattern NOT_GROUND = Pattern.compile("(leaves|_log$|_wood$|vine|mushroom_block|bamboo)");

    /** What Opus is told about the selection (the website reads the same things from its world files). */
    static DesignRequest request(Minecraft mc, Box sel, String text, String existing) {
        ClientLevel level = mc.level;
        int w = sel.sx(), d = sel.sz(), h = sel.sy();
        int[] terrain = new int[w * d];
        Map<String, Integer> groundCounts = new HashMap<>();
        int fromY = sel.y() + h + 48;
        BlockPos.MutableBlockPos p = new BlockPos.MutableBlockPos();
        for (int dz = 0; dz < d; dz++) {
            for (int dx = 0; dx < w; dx++) {
                int x = sel.x() + dx, z = sel.z() + dz, y = fromY;
                String found = "air";
                for (; y > fromY - 160; y--) {
                    BlockState s = level.getBlockState(p.set(x, y, z));
                    // Skips air, water, plants and flowers (nothing to stand on), and trees.
                    if (s.isAir() || s.getCollisionShape(level, p).isEmpty()) continue;
                    String name = BuiltInRegistries.BLOCK.getKey(s.getBlock()).getPath();
                    if (NOT_GROUND.matcher(name).find()) continue;
                    found = name;
                    break;
                }
                terrain[dz * w + dx] = Math.max(-16, Math.min(h, y - sel.y()));
                groundCounts.merge(found, 1, Integer::sum);
            }
        }
        Map<String, Integer> contents = new HashMap<>();
        int total = 0;
        for (int y = 0; y < h; y++) for (int z = 0; z < d; z++) for (int x = 0; x < w; x++) {
            Block b = level.getBlockState(p.set(sel.x() + x, sel.y() + y, sel.z() + z)).getBlock();
            contents.merge(BuiltInRegistries.BLOCK.getKey(b).getPath(), 1, Integer::sum);
            total++;
        }
        List<String> ground = new ArrayList<>();
        for (var e : top(groundCounts, 4)) ground.add(e.getKey().replace('_', ' '));
        List<String> inside = new ArrayList<>();
        for (var e : top(contents, 6)) inside.add(e.getKey().replace('_', ' ') + " " + Math.round(100.0 * e.getValue() / total) + "%");
        var player = mc.player;
        double cx = sel.x() + w / 2.0, cz = sel.z() + d / 2.0;
        double dx = player.getX() - cx, dz = player.getZ() - cz;
        String facing = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? "east" : "west") : (dz > 0 ? "south" : "north");
        List<DesignRequest.Image> send = new ArrayList<>();
        for (RefImages.Ref r : images) send.add(r.send());
        return new DesignRequest(text, send, w, d, h, terrain, ground, inside, facing, level.dimension().location().toString(), existing);
    }

    private static List<Map.Entry<String, Integer>> top(Map<String, Integer> counts, int n) {
        return counts.entrySet().stream()
                .sorted(Map.Entry.<String, Integer>comparingByValue(Comparator.reverseOrder()))
                .limit(n).toList();
    }

    private AiFill() {}
}
