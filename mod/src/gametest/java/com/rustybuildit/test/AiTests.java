package com.rustybuildit.test;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.rustybuildit.BuildMode;
import com.rustybuildit.RustyBuildIt;
import com.rustybuildit.ai.Design;
import com.rustybuildit.ai.DesignPrompt;
import com.rustybuildit.ai.DesignRequest;
import com.rustybuildit.ai.OpusDesigner;
import com.rustybuildit.edit.Box;
import com.rustybuildit.edit.Clip;
import com.rustybuildit.edit.EditService;
import com.rustybuildit.library.LibraryStore;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;

/** AI Fill without calling the real API: the design format, building, and the HTTP client against a stand-in server. */
@GameTestHolder(RustyBuildIt.MOD_ID)
@PrefixGameTestTemplate(false)
public final class AiTests {

    private static String resource(String name) throws IOException {
        try (InputStream in = AiTests.class.getResourceAsStream("/rustybuildit-test/" + name)) {
            if (in == null) throw new IOException("missing test resource " + name);
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    /** The mod builds a design exactly like the website (expected blocks made by the website's own code). */
    @GameTest(template = "empty")
    public static void renderMatchesWebsite(GameTestHelper h) throws IOException {
        JsonObject expected = JsonParser.parseString(resource("ai-design-expected.json")).getAsJsonObject();
        int w = expected.get("w").getAsInt(), ht = expected.get("h").getAsInt(), d = expected.get("d").getAsInt();
        Design raw = Design.fromJson(JsonParser.parseString(resource("ai-design.json")).getAsJsonObject());
        Design.Clean clean = raw.sanitize(w, ht, d);
        if (clean.dropped() != expected.get("dropped").getAsInt()) h.fail("dropped " + clean.dropped() + " vs website " + expected.get("dropped"));
        JsonElement webDesign = expected.get("design");
        if (!clean.design().toJson().equals(webDesign)) h.fail("sanitized design differs:\n" + clean.design().toJson() + "\nwebsite:\n" + webDesign);

        Design.Rendered r = clean.design().render(w, ht, d, s -> EditService.lookupBlock(h.getLevel(), s));
        if (!r.unknown().isEmpty()) h.fail("unknown blocks " + r.unknown());
        JsonArray blocks = expected.getAsJsonArray("blocks");
        if (r.changed() != blocks.size()) h.fail("changed " + r.changed() + " blocks, website " + blocks.size());
        Clip c = r.clip();
        for (JsonElement e : blocks) {
            JsonArray b = e.getAsJsonArray();
            int x = b.get(0).getAsInt(), y = b.get(1).getAsInt(), z = b.get(2).getAsInt();
            BlockState want = EditService.lookupBlock(h.getLevel(), b.get(3).getAsString());
            BlockState got = c.state(c.index(x, y, z));
            if (got != want) h.fail("at " + x + "," + y + "," + z + ": " + got + " vs website " + b.get(3).getAsString());
        }
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void unknownBlocksAreSkipped(GameTestHelper h) {
        Design d = new Design("t", "d", List.of(
                new Design.Op(Design.Kind.FILL, 0, 0, 0, 2, 2, 2, "minecraft:stone"),
                new Design.Op(Design.Kind.FILL, 0, 0, 0, 2, 0, 2, "minecraft:not_a_real_block"),
                new Design.Op(Design.Kind.FILL, 1, 1, 1, 1, 1, 1, "minecraft:oak_log[axis=sideways]")));
        Design.Rendered r = d.sanitize(3, 3, 3).design().render(3, 3, 3, s -> EditService.lookupBlock(h.getLevel(), s));
        if (!r.unknown().equals(List.of("minecraft:not_a_real_block"))) h.fail("unknown: " + r.unknown());
        Clip c = r.clip();
        if (c.state(c.index(0, 0, 0)) != Blocks.STONE.defaultBlockState()) h.fail("unknown block overwrote stone");
        if (c.state(c.index(1, 1, 1)).getBlock() != Blocks.OAK_LOG) h.fail("a bad property should fall back to the block's default");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void tagRoundTrip(GameTestHelper h) throws IOException {
        Design d = Design.fromJson(JsonParser.parseString(resource("ai-design.json")).getAsJsonObject()).sanitize(12, 8, 10).design();
        Design back = Design.fromTag(d.toTag());
        if (!back.equals(d)) h.fail("design changed going through NBT");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void promptLoads(GameTestHelper h) throws IOException {
        String s = DesignPrompt.system();
        if (s.contains("{{") || s.contains("<!--")) h.fail("placeholders or comments left in the prompt");
        if (!s.contains("You are an expert Minecraft") || !s.contains(Design.STAIR_HEADROOM + " blocks of air")) h.fail("prompt text: " + s.substring(0, 80));
        h.succeed();
    }

    /** ai_build builds the design in the selection as one undoable edit, leaving untouched blocks alone. */
    @GameTest(template = "empty_large")
    public static void aiBuildAndUndo(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        h.setBlock(new BlockPos(5, 3, 5), Blocks.GOLD_BLOCK); // inside the area, not touched by the design
        BlockPos a = h.absolutePos(new BlockPos(1, 1, 1));
        Box sel = new Box(a.getX(), a.getY(), a.getZ(), 6, 4, 6);
        Design d = new Design("Test hut", "A hut.", List.of(
                new Design.Op(Design.Kind.FILL, 0, 0, 0, 5, 0, 5, "minecraft:stone_bricks"),
                new Design.Op(Design.Kind.WALLS, 0, 1, 0, 3, 3, 3, "minecraft:oak_planks"),
                new Design.Op(Design.Kind.FILL, -5, 0, -5, 0, 0, 0, "minecraft:diamond_block")));
        CompoundTag t = new CompoundTag();
        t.put("sel", sel.save());
        t.put("design", d.toTag());
        EditService.handle(p, "ai_build", t);
        var res = EditService.lastResult;
        if (!res.ok()) h.fail("ai_build: " + res.message());
        if (!"AI: Test hut".equals(res.info().getString("undo"))) h.fail("undo label " + res.info().getString("undo"));
        if (res.info().getInt("ai_changed") != 36 + 12 * 3) h.fail("changed " + res.info().getInt("ai_changed"));
        h.assertBlockPresent(Blocks.DIAMOND_BLOCK, new BlockPos(1, 1, 1)); // clamped into the area
        h.assertBlockPresent(Blocks.STONE_BRICKS, new BlockPos(6, 1, 6));
        h.assertBlockPresent(Blocks.OAK_PLANKS, new BlockPos(1, 2, 1));
        h.assertBlockPresent(Blocks.AIR, new BlockPos(2, 2, 2)); // inside the walls: untouched
        h.assertBlockPresent(Blocks.GOLD_BLOCK, new BlockPos(5, 3, 5));
        CompoundTag u = new CompoundTag();
        EditService.handle(p, "undo", u);
        h.assertBlockPresent(Blocks.AIR, new BlockPos(6, 1, 6));
        h.assertBlockPresent(Blocks.GOLD_BLOCK, new BlockPos(5, 3, 5));
        // Too big for Opus is refused.
        CompoundTag big = new CompoundTag();
        big.put("sel", new Box(a.getX(), a.getY(), a.getZ(), 65, 4, 6).save());
        big.put("design", d.toTag());
        EditService.handle(p, "ai_build", big);
        if (EditService.lastResult.ok()) h.fail("a 65-wide area should be refused");
        h.succeed();
    }

    /** A design saved with its plan keeps gaps (untouched blocks) and the plan through export and import. */
    @GameTest(template = "empty")
    public static void libraryKeepsPlanAndGaps(GameTestHelper h) throws IOException {
        Path dir = Files.createTempDirectory("rustybuildit-ai").resolve("library");
        LibraryStore lib = new LibraryStore(dir);
        Design d = new Design("Pillar", "One pillar.", List.of(new Design.Op(Design.Kind.FILL, 1, 0, 1, 1, 2, 1, "minecraft:stone")));
        Design.Rendered r = d.render(3, 3, 3, s -> EditService.lookupBlock(h.getLevel(), s));
        JsonObject plan = d.plan("a pillar", OpusDesigner.MODEL, 1_700_000_000_000L, 3, 3, 3,
                List.of(new DesignRequest.Image("image/png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")));
        LibraryStore.Item item = lib.save("Pillar", r.clip(), null, plan);
        if (!item.plan() || item.count() != 3) h.fail("item " + item);
        Clip back = lib.load(item.id(), h.getLevel().registryAccess().lookupOrThrow(net.minecraft.core.registries.Registries.BLOCK), null);
        if (back.state(back.index(0, 0, 0)) != null) h.fail("a gap came back as " + back.state(back.index(0, 0, 0)));
        if (back.state(back.index(1, 2, 1)) != Blocks.STONE.defaultBlockState()) h.fail("pillar top");
        if (Files.size(dir.resolve("items").resolve(item.id()).resolve("positions.bin")) != 3 * 12) h.fail("only the 3 touched positions should be stored");
        Path zip = lib.export(null, "ai-test");
        LibraryStore other = new LibraryStore(Files.createTempDirectory("rustybuildit-ai2").resolve("library"));
        other.importZip(zip);
        LibraryStore.Item imported = other.list().get(0);
        if (!imported.plan()) h.fail("plan lost in export/import");
        String planText = Files.readString(other.dir().resolve("items").resolve(imported.id()).resolve("plan.json"));
        if (!planText.contains("a pillar")) h.fail("plan.json: " + planText);
        // Copy for checking with the website's reader.
        Files.copy(zip, Path.of("ai-plan-export.zip"), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        h.succeed();
    }

    // ---- the HTTP client against a stand-in API server ----

    private record Reply(int status, Map<String, String> headers, String body) {}

    private static final class FakeApi implements AutoCloseable {
        final HttpServer server;
        final List<Reply> replies;
        final AtomicInteger calls = new AtomicInteger();
        final Map<String, String> lastHeaders = new ConcurrentHashMap<>();
        volatile String lastBody;

        FakeApi(Reply... replies) throws IOException {
            this.replies = List.of(replies);
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/v1/messages", ex -> {
                int i = Math.min(calls.getAndIncrement(), this.replies.size() - 1);
                for (String k : new String[] {"x-api-key", "anthropic-version", "anthropic-beta", "content-type"}) {
                    String v = ex.getRequestHeaders().getFirst(k);
                    if (v != null) lastHeaders.put(k, v);
                }
                lastBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                Reply r = this.replies.get(i);
                r.headers().forEach((k, v) -> ex.getResponseHeaders().add(k, v));
                byte[] b = r.body().getBytes(StandardCharsets.UTF_8);
                ex.sendResponseHeaders(r.status(), b.length);
                try (OutputStream o = ex.getResponseBody()) {
                    o.write(b);
                }
            });
            server.start();
        }

        URI uri() {
            return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/messages");
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static String sse(String type, String json) {
        return "event: " + type + "\ndata: " + json + "\n\n";
    }

    /** A streamed reply: thinking, a fallback switch, then the design JSON split across deltas. */
    private static String stream(String designJson, String stop) {
        StringBuilder b = new StringBuilder();
        b.append(sse("message_start", "{\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-opus-5-5\",\"content\":[],\"usage\":{\"input_tokens\":1234,\"output_tokens\":1}}}"));
        b.append(sse("ping", "{\"type\":\"ping\"}"));
        b.append(sse("content_block_start", "{\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"thinking\",\"thinking\":\"\",\"signature\":\"\"}}"));
        b.append(sse("content_block_delta", "{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"\"}}"));
        b.append(sse("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":0}"));
        b.append(sse("content_block_start", "{\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}"));
        int cut = designJson.length() / 2;
        b.append(sse("content_block_delta", "{\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":" + quote(designJson.substring(0, cut)) + "}}"));
        b.append(sse("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":1}"));
        b.append(sse("content_block_start", "{\"type\":\"content_block_start\",\"index\":2,\"content_block\":{\"type\":\"fallback\",\"from\":{\"model\":\"claude-opus-5-5\"},\"to\":{\"model\":\"claude-opus-5\"}}}"));
        b.append(sse("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":2}"));
        b.append(sse("content_block_start", "{\"type\":\"content_block_start\",\"index\":3,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}"));
        b.append(sse("content_block_delta", "{\"type\":\"content_block_delta\",\"index\":3,\"delta\":{\"type\":\"text_delta\",\"text\":" + quote(designJson.substring(cut)) + "}}"));
        b.append(sse("content_block_stop", "{\"type\":\"content_block_stop\",\"index\":3}"));
        b.append(sse("message_delta", "{\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"" + stop + "\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":5678}}"));
        b.append(sse("message_stop", "{\"type\":\"message_stop\"}"));
        return b.toString();
    }

    private static String quote(String s) {
        return new com.google.gson.Gson().toJson(s);
    }

    private static DesignRequest request(int images) {
        List<DesignRequest.Image> imgs = new ArrayList<>();
        for (int i = 0; i < images; i++) imgs.add(new DesignRequest.Image("image/png", "iVBORw0KGgo="));
        return new DesignRequest("a small hut", imgs, 12, 10, 8, new int[12 * 10], List.of("grass block"), List.of("air 100%"), "south", "minecraft:overworld", null);
    }

    private static final String FAKE_KEY = "sk-ant-test-not-a-real-key-0000";

    @GameTest(template = "empty", timeoutTicks = 400)
    public static void streamsADesign(GameTestHelper h) throws Exception {
        String design = resource("ai-design.json");
        try (FakeApi api = new FakeApi(new Reply(200, Map.of("content-type", "text/event-stream"), stream(design, "end_turn")))) {
            OpusDesigner.Result r = new OpusDesigner(api.uri()).design(FAKE_KEY, "SYSTEM", request(2));
            if (!r.design().title().equals("Fixture house")) h.fail("title " + r.design().title());
            if (r.design().operations().size() != 12 || r.dropped() != 1) h.fail("ops " + r.design().operations().size() + " dropped " + r.dropped());
            if (r.inputTokens() != 1234 || r.outputTokens() != 5678) h.fail("usage " + r.inputTokens() + "/" + r.outputTokens());
            if (!FAKE_KEY.equals(api.lastHeaders.get("x-api-key"))) h.fail("key header");
            if (!"2026-10-21".equals(api.lastHeaders.get("anthropic-version"))) h.fail("version " + api.lastHeaders.get("anthropic-version"));
            if (!"server-side-fallback-2026-07-01".equals(api.lastHeaders.get("anthropic-beta"))) h.fail("beta " + api.lastHeaders.get("anthropic-beta"));
            JsonObject body = JsonParser.parseString(api.lastBody).getAsJsonObject();
            if (!body.get("model").getAsString().equals("claude-opus-5-5") || !body.get("stream").getAsBoolean()
                    || body.get("max_tokens").getAsInt() != 128000 || !body.get("fallbacks").getAsString().equals("default")
                    || !body.getAsJsonObject("thinking").get("type").getAsString().equals("adaptive")
                    || !body.getAsJsonObject("output_config").get("effort").getAsString().equals("medium")
                    || !body.getAsJsonObject("output_config").getAsJsonObject("format").get("type").getAsString().equals("json_schema")
                    || !body.get("system").getAsString().equals("SYSTEM")) h.fail("request body " + api.lastBody.substring(0, 300));
            JsonArray content = body.getAsJsonArray("messages").get(0).getAsJsonObject().getAsJsonArray("content");
            String kinds = "";
            for (JsonElement e : content) kinds += e.getAsJsonObject().get("type").getAsString() + ",";
            if (!kinds.equals("text,image,text,image,text,")) h.fail("content order " + kinds);
            if (!content.get(0).getAsJsonObject().get("text").getAsString().equals("Reference image 1:")) h.fail("image label");
            String text = content.get(4).getAsJsonObject().get("text").getAsString();
            if (!text.startsWith("Request: a small hut\n\nThe player attached 2 reference images") || !text.contains("from the south, so put any entrance on the south side (z = 9)")) {
                h.fail("describe text:\n" + text);
            }
        }
        h.succeed();
    }

    @GameTest(template = "empty", timeoutTicks = 600)
    public static void reportsProblems(GameTestHelper h) throws Exception {
        String design = resource("ai-design.json");
        // A refusal, a cut-off design, a bad key, and an error event in the stream.
        expectFailure(h, new Reply(200, Map.of(), stream(design, "refusal")), "declined");
        expectFailure(h, new Reply(200, Map.of(), stream(design, "max_tokens")), "too long");
        expectFailure(h, new Reply(401, Map.of(), "{\"type\":\"error\",\"error\":{\"type\":\"authentication_error\",\"message\":\"invalid x-api-key " + FAKE_KEY + "\"}}"), "key was rejected");
        expectFailure(h, new Reply(400, Map.of(), "{\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"Your credit balance is too low to access the Anthropic API.\"}}"), "credit balance is too low");
        expectFailure(h, new Reply(200, Map.of(), sse("message_start", "{\"type\":\"message_start\",\"message\":{\"model\":\"claude-opus-5-5\",\"usage\":{\"input_tokens\":1}}}")
                + sse("error", "{\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}")), "overloaded");
        expectFailure(h, new Reply(200, Map.of(), sse("message_start", "{\"type\":\"message_start\",\"message\":{\"model\":\"claude-opus-5-5\",\"usage\":{\"input_tokens\":1}}}")), "ended early");
        // Overloaded once, then fine: retried.
        try (FakeApi api = new FakeApi(new Reply(529, Map.of("retry-after", "1"), "{\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}"),
                new Reply(200, Map.of(), stream(design, "end_turn")))) {
            new OpusDesigner(api.uri()).design(FAKE_KEY, "S", request(0));
            JsonObject usual = JsonParser.parseString(api.lastBody).getAsJsonObject();
            new OpusDesigner(api.uri()).limits(OpusDesigner.Effort.HIGH, 32_000).design(FAKE_KEY, "S", request(0));
            JsonObject set = JsonParser.parseString(api.lastBody).getAsJsonObject();
            if (set.get("max_tokens").getAsInt() != 32000 || !set.getAsJsonObject("output_config").get("effort").getAsString().equals("high")
                    || usual.get("max_tokens").getAsInt() != 128000) h.fail("the settings weren't sent");
            if (api.calls.get() != 3) h.fail("expected a retry, calls " + api.calls.get());
        }
        // Checked before anything is sent.
        try {
            new OpusDesigner(URI.create("http://127.0.0.1:9/")).design(null, "S", request(0));
            h.fail("no key should fail");
        } catch (OpusDesigner.Failure e) {
            if (!e.getMessage().contains("API key")) h.fail(e.getMessage());
        }
        h.succeed();
    }

    private static void expectFailure(GameTestHelper h, Reply reply, String words) throws Exception {
        try (FakeApi api = new FakeApi(reply)) {
            new OpusDesigner(api.uri()).design(FAKE_KEY, "S", request(0));
            h.fail("expected a failure with \"" + words + "\"");
        } catch (OpusDesigner.Failure e) {
            if (!e.getMessage().contains(words)) h.fail("got \"" + e.getMessage() + "\", wanted \"" + words + "\"");
            if (e.getMessage().contains(FAKE_KEY)) h.fail("the key leaked into a message");
        }
    }

    @GameTest(template = "empty", timeoutTicks = 400)
    public static void cancelStopsTheRequest(GameTestHelper h) throws Exception {
        // A server that sends the start of a stream and then stalls.
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/messages", ex -> {
            ex.getRequestBody().readAllBytes();
            ex.sendResponseHeaders(200, 0);
            OutputStream o = ex.getResponseBody();
            o.write(sse("message_start", "{\"type\":\"message_start\",\"message\":{\"model\":\"claude-opus-5-5\",\"usage\":{\"input_tokens\":1}}}").getBytes(StandardCharsets.UTF_8));
            o.flush();
            try {
                Thread.sleep(20_000);
            } catch (InterruptedException ignored) {
            }
            o.close();
        });
        server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        server.start();
        try {
            OpusDesigner d = new OpusDesigner(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/messages"));
            new Thread(() -> {
                try {
                    Thread.sleep(500);
                } catch (InterruptedException ignored) {
                }
                d.cancel();
            }).start();
            long t0 = System.currentTimeMillis();
            try {
                d.design(FAKE_KEY, "S", request(0));
                h.fail("cancel should stop it");
            } catch (java.util.concurrent.CancellationException expected) {
                if (System.currentTimeMillis() - t0 > 5000) h.fail("cancel took too long");
            }
        } finally {
            server.stop(0);
        }
        h.succeed();
    }

    /** A server that never answers, goes quiet partway, or only ever sends keep-alives. */
    @GameTest(template = "empty", timeoutTicks = 400)
    public static void givesUpWhenItTakesTooLong(GameTestHelper h) throws Exception {
        String start = sse("message_start", "{\"type\":\"message_start\",\"message\":{\"model\":\"claude-opus-5-5\",\"usage\":{\"input_tokens\":1}}}");
        String ping = sse("ping", "{\"type\":\"ping\"}");
        for (String how : new String[] {"never answers", "goes quiet", "only pings"}) {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            var pool = java.util.concurrent.Executors.newCachedThreadPool();
            server.createContext("/v1/messages", ex -> {
                ex.getRequestBody().readAllBytes();
                try {
                    if (how.equals("never answers")) Thread.sleep(8000);
                    ex.sendResponseHeaders(200, 0);
                    OutputStream o = ex.getResponseBody();
                    o.write(start.getBytes(StandardCharsets.UTF_8));
                    o.flush();
                    for (int i = 0; i < 80; i++) {
                        Thread.sleep(100);
                        if (how.equals("only pings")) {
                            o.write(ping.getBytes(StandardCharsets.UTF_8));
                            o.flush();
                        }
                    }
                } catch (InterruptedException ignored) {
                }
                ex.close();
            });
            server.setExecutor(pool);
            server.start();
            long t0 = System.currentTimeMillis();
            try {
                // Keep-alives count as data, so that one runs until the total limit.
                new OpusDesigner(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/messages"),
                        java.time.Duration.ofMillis(600), java.time.Duration.ofMillis(1800)).design(FAKE_KEY, "S", request(0));
                h.fail(how + ": should give up");
            } catch (OpusDesigner.Failure e) {
                long ms = System.currentTimeMillis() - t0;
                boolean pings = how.equals("only pings");
                if (!e.getMessage().contains(pings ? "took too long" : "stopped responding")) h.fail(how + ": " + e.getMessage());
                if (ms > 4000 || pings && ms < 1500) h.fail(how + ": gave up after " + ms + " ms");
            } finally {
                server.stop(0);
                pool.shutdownNow();
            }
        }
        h.succeed();
    }

    // ---- Update existing blocks ----

    /** Reads the text Opus gets back into blocks (properties left out have their default value). */
    private static BlockState[] parseExisting(GameTestHelper h, String text, int w, int ht, int d) {
        BlockState[] out = new BlockState[w * ht * d];
        java.util.Arrays.fill(out, Blocks.AIR.defaultBlockState());
        for (String line : text.split("\n")) {
            int at = line.indexOf(": ");
            BlockState s = EditService.lookupBlock(h.getLevel(), line.substring(0, at));
            for (String box : line.substring(at + 2).split(" ")) {
                String[] ends = box.split("\\.\\.");
                int[] a = java.util.Arrays.stream(ends[0].split(",")).mapToInt(Integer::parseInt).toArray();
                int[] b = ends.length == 1 ? a : java.util.Arrays.stream(ends[1].split(",")).mapToInt(Integer::parseInt).toArray();
                for (int y = a[1]; y <= b[1]; y++) for (int z = a[2]; z <= b[2]; z++) for (int x = a[0]; x <= b[0]; x++) {
                    int i = (y * d + z) * w + x;
                    if (!out[i].isAir()) h.fail("listed twice: " + x + "," + y + "," + z);
                    out[i] = s;
                }
            }
        }
        return out;
    }

    @GameTest(template = "empty")
    public static void existingBlocksAreExact(GameTestHelper h) {
        var stairs = Blocks.OAK_STAIRS.defaultBlockState().setValue(net.minecraft.world.level.block.StairBlock.FACING, net.minecraft.core.Direction.EAST);
        BlockState[] kinds = {Blocks.AIR.defaultBlockState(), Blocks.STONE.defaultBlockState(), stairs, Blocks.OAK_PLANKS.defaultBlockState()};
        int w = 9, ht = 7, d = 8;
        BlockState[] states = new BlockState[w * ht * d];
        java.util.Random rnd = new java.util.Random(5);
        for (int y = 0, i = 0; y < ht; y++) for (int z = 0; z < d; z++) for (int x = 0; x < w; x++, i++) {
            states[i] = y == 0 ? kinds[1] : x == 0 || z == 0 ? kinds[3] : kinds[rnd.nextInt(3)];
        }
        String text = com.rustybuildit.ai.ExistingBlocks.describe(new Clip(w, ht, d, states, Map.of()));
        if (!text.contains("minecraft:oak_stairs[facing=east]: ")) h.fail("stairs should keep their direction:\n" + text);
        if (!text.startsWith("minecraft:stone: 0,0,0..8,0,7")) h.fail("the floor should be one box:\n" + text);
        BlockState[] back = parseExisting(h, text, w, ht, d);
        for (int i = 0; i < states.length; i++) if (back[i] != states[i]) h.fail("block " + i + ": " + back[i] + " not " + states[i]);
        // Too much detail is refused, not cut off.
        BlockState[] noisy = new BlockState[64 * 64 * 64];
        for (int i = 0; i < noisy.length; i++) noisy[i] = kinds[1 + rnd.nextInt(3)];
        try {
            com.rustybuildit.ai.ExistingBlocks.describe(new Clip(64, 64, 64, noisy, Map.of()));
            h.fail("a selection with too much detail was accepted");
        } catch (IllegalArgumentException e) {
            if (!e.getMessage().contains("smaller part")) h.fail("message: " + e.getMessage());
        }
        h.succeed();
    }

    /** The whole path on the server: read, build only the changes, keep the chest's contents, undo. */
    @GameTest(template = "empty_large")
    public static void modifiesWhatIsThere(GameTestHelper h) {
        ServerPlayer p = h.makeMockServerPlayerInLevel();
        BuildMode.enter(p);
        BlockPos a = h.absolutePos(new BlockPos(1, 1, 1));
        Box sel = new Box(a.getX(), a.getY(), a.getZ(), 5, 4, 5);
        CompoundTag look = new CompoundTag();
        look.put("sel", sel.save());
        look.putBoolean("modify", true);
        EditService.handle(p, "ai_look", look.copy());
        if (EditService.lastResult.ok()) h.fail("an empty selection has nothing to modify");
        for (int x = 1; x <= 5; x++) h.setBlock(new BlockPos(x, 1, 1), Blocks.OAK_PLANKS);
        BlockPos chest = new BlockPos(3, 1, 3);
        h.setBlock(chest, Blocks.CHEST);
        var diamonds = new net.minecraft.world.item.ItemStack(net.minecraft.world.item.Items.DIAMOND, 3);
        ((net.minecraft.world.level.block.entity.ChestBlockEntity) h.getBlockEntity(chest)).setItem(0, diamonds);
        EditService.handle(p, "ai_look", look.copy());
        String text = new String(EditService.lastResult.info().getByteArray("existing"), StandardCharsets.UTF_8);
        if (!text.equals("minecraft:oak_planks: 0,0,0..4,0,0\nminecraft:chest: 2,0,2")) h.fail("existing:\n" + text);
        String message = new DesignRequest("add glass", List.of(), 5, 5, 4, new int[25], List.of(), List.of(), "south",
                "minecraft:overworld", text).describe();
        if (!message.contains("MODIFY WHAT IS ALREADY HERE") || !message.contains(text)) h.fail("message:\n" + message);
        if (request(0).describe().contains("MODIFY")) h.fail("a new build shouldn't get the modify instructions");
        // The design repeats the wall and the chest, and changes one block of the wall.
        CompoundTag t = look.copy();
        t.put("design", new Design("Glass", "Glass.", List.of(
                new Design.Op(Design.Kind.FILL, 0, 0, 0, 4, 0, 0, "minecraft:oak_planks"),
                new Design.Op(Design.Kind.FILL, 2, 0, 2, 2, 0, 2, "minecraft:chest"),
                new Design.Op(Design.Kind.FILL, 2, 0, 0, 2, 0, 0, "minecraft:glass"))).toTag());
        EditService.handle(p, "ai_build", t.copy());
        var res = EditService.lastResult;
        if (!res.ok() || res.info().getInt("ai_changed") != 1) h.fail("changed " + res.info().getInt("ai_changed") + " " + res.message());
        h.assertBlockPresent(Blocks.GLASS, new BlockPos(3, 1, 1));
        h.assertBlockPresent(Blocks.OAK_PLANKS, new BlockPos(1, 1, 1));
        var in = ((net.minecraft.world.level.block.entity.ChestBlockEntity) h.getBlockEntity(chest)).getItem(0);
        if (in.getCount() != 3) h.fail("the chest lost its contents: " + in);
        EditService.handle(p, "ai_build", t.copy());
        if (EditService.lastResult.ok()) h.fail("a design that changes nothing should say so");
        EditService.handle(p, "undo", new CompoundTag());
        h.assertBlockPresent(Blocks.OAK_PLANKS, new BlockPos(3, 1, 1));
        h.succeed();
    }
}
