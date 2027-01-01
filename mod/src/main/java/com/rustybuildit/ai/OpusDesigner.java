package com.rustybuildit.ai;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Asks Claude Opus for a design over the Anthropic Messages API, with Java's own HTTP client (no
 * extra libraries in the mod jar). The request matches the website's server (designHandler.ts):
 * streaming, adaptive thinking at the chosen effort, structured JSON output in the Design schema, and
 * the server-side refusal fallback.
 *
 * <p>The player's API key goes only in the x-api-key header of requests to api.anthropic.com. It
 * is never logged or put in a message.
 */
public final class OpusDesigner {
    public static final String MODEL = "claude-opus-5-5";
    static final String API_VERSION = "2026-10-21";
    static final String FALLBACK_BETA = "server-side-fallback-2026-07-01";
    private static final URI ANTHROPIC = URI.create("https://api.anthropic.com/v1/messages");
    private static final int MAX_RETRIES = 2;
    /** Most tokens one design may use, thinking included (the model's maximum). */
    public static final int MAX_TOKENS = 128_000;
    /** The token limits players can choose from. */
    public static final List<Integer> TOKEN_LIMITS = List.of(32_000, 64_000, MAX_TOKENS);
    /** Dollars for a million output tokens, to show what a limit can cost. */
    private static final double OUTPUT_PRICE = 20;

    /** How much Claude thinks. */
    public enum Effort { MEDIUM, HIGH }

    /** The most a design's output can cost at a token limit, e.g. "$2.56". */
    public static String maxCost(int tokens) {
        return String.format(Locale.ROOT, "$%.2f", tokens / 1e6 * OUTPUT_PRICE);
    }

    /** Give up after this long with no data at all (Claude sends keep-alives while it thinks)... */
    private static final Duration SILENT_LIMIT = Duration.ofMinutes(2);
    /** ...or this long in total. The website stops at 14 minutes because of its host. */
    private static final Duration TOTAL_LIMIT = Duration.ofMinutes(25);
    private static final Gson GSON = new Gson();

    /** A design ready to build, and what it cost. */
    public record Result(Design design, int dropped, long inputTokens, long outputTokens, String model) {}

    /** A problem to show the player (never contains the key). */
    public static final class Failure extends Exception {
        public Failure(String m) { super(m); }
    }

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30)).build();
    private final URI endpoint;
    private volatile boolean cancelled;
    private volatile CompletableFuture<?> pending;
    private volatile InputStream body;
    private final Duration silentLimit, totalLimit;
    private volatile long lastData;
    private volatile String gaveUp;
    private Effort effort = Effort.MEDIUM;
    private int maxTokens = MAX_TOKENS;

    // Progress, read by the UI thread.
    public volatile boolean writing;
    public volatile int chars;

    public OpusDesigner() {
        this(ANTHROPIC);
    }

    /** For tests: a stand-in server. */
    public OpusDesigner(URI endpoint) {
        this(endpoint, SILENT_LIMIT, TOTAL_LIMIT);
    }

    /** For tests: a stand-in server and shorter time limits. */
    public OpusDesigner(URI endpoint, Duration silentLimit, Duration totalLimit) {
        this.endpoint = endpoint;
        this.silentLimit = silentLimit;
        this.totalLimit = totalLimit;
    }

    /** Sets how much Claude thinks and the most tokens it may use. Call before design(). */
    public OpusDesigner limits(Effort effort, int maxTokens) {
        this.effort = effort;
        this.maxTokens = maxTokens;
        return this;
    }

    /** Stops the request (from any thread); design() then throws CancellationException. */
    public void cancel() {
        cancelled = true;
        stop();
    }

    private void stop() {
        CompletableFuture<?> f = pending;
        if (f != null) f.cancel(true);
        InputStream b = body;
        if (b != null) {
            try {
                b.close();
            } catch (IOException ignored) {
            }
        }
    }

    public boolean isCancelled() {
        return cancelled;
    }

    /** Runs one design (blocking; call it off the game thread). */
    public Result design(String apiKey, String system, DesignRequest req) throws Failure {
        Thread watch = new Thread(this::watch, "rustybuildit-ai-watch");
        watch.setDaemon(true);
        lastData = System.nanoTime();
        watch.start();
        try {
            return request(apiKey, system, req);
        } catch (Failure | CancellationException e) {
            if (gaveUp != null && !cancelled) throw new Failure(gaveUp);
            throw e;
        } finally {
            watch.interrupt();
        }
    }

    /** Stops the request when a time limit runs out; design() then fails with the reason. */
    private void watch() {
        long start = System.nanoTime();
        long every = Math.clamp(silentLimit.toMillis() / 10, 10, 1000);
        try {
            while (true) {
                Thread.sleep(every);
                long now = System.nanoTime();
                if (gaveUp == null) {
                    if (now - start > totalLimit.toNanos()) {
                        gaveUp = "The design took too long and was stopped. Try a smaller area or a simpler request.";
                    } else if (now - lastData > silentLimit.toNanos()) {
                        gaveUp = "Claude stopped responding, so the design was stopped. Try again.";
                    }
                }
                // Every time round, in case the request was between steps.
                if (gaveUp != null) stop();
            }
        } catch (InterruptedException done) {
            // The design finished.
        }
    }

    private Result request(String apiKey, String system, DesignRequest req) throws Failure {
        String problem = req.problem();
        if (problem != null) throw new Failure(problem);
        if (apiKey == null || apiKey.isBlank()) throw new Failure(noKey());
        String json = GSON.toJson(requestBody(system, req));
        HttpRequest httpReq = HttpRequest.newBuilder(endpoint)
                .header("content-type", "application/json")
                .header("x-api-key", apiKey.trim())
                .header("anthropic-version", API_VERSION)
                .header("anthropic-beta", FALLBACK_BETA)
                .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8))
                .build();

        for (int attempt = 0; ; attempt++) {
            HttpResponse<InputStream> res = send(httpReq);
            int status = res.statusCode();
            body = res.body();
            if (cancelled) stop();
            if (status == 200) {
                return read(res.body(), req);
            }
            String text = readSome(res.body());
            if (retryable(status) && attempt < MAX_RETRIES && !cancelled) {
                long wait = res.headers().firstValue("retry-after").map(OpusDesigner::seconds).orElse(attempt == 0 ? 2L : 6L);
                sleep(Math.min(60, Math.max(1, wait)) * 1000);
                continue;
            }
            throw new Failure(friendly(status, text));
        }
    }

    JsonObject requestBody(String system, DesignRequest req) {
        JsonObject o = new JsonObject();
        o.addProperty("model", MODEL);
        o.addProperty("max_tokens", maxTokens);
        o.addProperty("stream", true);
        JsonObject thinking = new JsonObject();
        thinking.addProperty("type", "adaptive");
        o.add("thinking", thinking);
        JsonObject output = new JsonObject();
        output.addProperty("effort", effort.name().toLowerCase(Locale.ROOT));
        JsonObject format = new JsonObject();
        format.addProperty("type", "json_schema");
        format.add("schema", Design.jsonSchema());
        output.add("format", format);
        o.add("output_config", output);
        // If a safety classifier declines, the API retries on a fallback model in the same call.
        o.addProperty("fallbacks", "default");
        o.addProperty("system", system);
        JsonArray content = new JsonArray();
        for (int i = 0; i < req.images().size(); i++) {
            DesignRequest.Image img = req.images().get(i);
            if (req.images().size() > 1) content.add(text("Reference image " + (i + 1) + ":"));
            JsonObject source = new JsonObject();
            source.addProperty("type", "base64");
            source.addProperty("media_type", img.mediaType());
            source.addProperty("data", img.data());
            JsonObject block = new JsonObject();
            block.addProperty("type", "image");
            block.add("source", source);
            content.add(block);
        }
        content.add(text(req.describe()));
        JsonObject user = new JsonObject();
        user.addProperty("role", "user");
        user.add("content", content);
        JsonArray messages = new JsonArray();
        messages.add(user);
        o.add("messages", messages);
        return o;
    }

    private static JsonObject text(String s) {
        JsonObject t = new JsonObject();
        t.addProperty("type", "text");
        t.addProperty("text", s);
        return t;
    }

    private HttpResponse<InputStream> send(HttpRequest r) throws Failure {
        if (cancelled || gaveUp != null) throw new CancellationException();
        lastData = System.nanoTime();
        CompletableFuture<HttpResponse<InputStream>> f = http.sendAsync(r, HttpResponse.BodyHandlers.ofInputStream());
        pending = f;
        try {
            return f.get();
        } catch (CancellationException e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CancellationException();
        } catch (ExecutionException e) {
            if (cancelled) throw new CancellationException();
            throw new Failure("Couldn't reach the Anthropic API (" + e.getCause().getClass().getSimpleName()
                    + "). Check your internet connection and try again.");
        } finally {
            pending = null;
        }
    }

    /** Reads the event stream until the message ends. */
    Result read(InputStream in, DesignRequest req) throws Failure {
        StringBuilder out = new StringBuilder();
        String stop = null, model = MODEL;
        long input = 0, output = 0;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            StringBuilder data = new StringBuilder();
            String line;
            boolean ended = false;
            while ((line = r.readLine()) != null) {
                lastData = System.nanoTime();
                if (line.startsWith("data:")) {
                    data.append(line.substring(line.startsWith("data: ") ? 6 : 5));
                    continue;
                }
                if (!line.isEmpty() || data.isEmpty()) continue;
                JsonObject e = JsonParser.parseString(data.toString()).getAsJsonObject();
                data.setLength(0);
                switch (str(e, "type")) {
                    case "message_start" -> {
                        JsonObject m = e.getAsJsonObject("message");
                        model = str(m, "model");
                        JsonObject u = m.getAsJsonObject("usage");
                        if (u != null) input = num(u, "input_tokens", input);
                    }
                    case "content_block_delta" -> {
                        JsonObject d = e.getAsJsonObject("delta");
                        if ("text_delta".equals(str(d, "type"))) {
                            String t = str(d, "text");
                            out.append(t);
                            writing = true;
                            chars += t.length();
                        }
                    }
                    case "message_delta" -> {
                        JsonObject d = e.getAsJsonObject("delta");
                        if (d != null && d.has("stop_reason") && !d.get("stop_reason").isJsonNull()) stop = d.get("stop_reason").getAsString();
                        JsonObject u = e.getAsJsonObject("usage");
                        if (u != null) {
                            output = num(u, "output_tokens", output);
                            input = num(u, "input_tokens", input);
                        }
                    }
                    case "message_stop" -> ended = true;
                    case "error" -> {
                        JsonObject err = e.getAsJsonObject("error");
                        String type = err == null ? "" : str(err, "type");
                        if ("overloaded_error".equals(type)) throw new Failure("Anthropic's servers are overloaded right now. Try again in a minute.");
                        throw new Failure("The Anthropic API stopped with an error: " + (err == null ? "unknown" : str(err, "message")));
                    }
                    default -> {
                    }
                }
                if (ended) break;
            }
            if (!ended) {
                if (cancelled) throw new CancellationException();
                throw new Failure("The connection to the Anthropic API ended early. Try again.");
            }
        } catch (IOException e) {
            if (cancelled) throw new CancellationException();
            throw new Failure("The connection to the Anthropic API broke (" + e.getClass().getSimpleName() + "). Try again.");
        } catch (RuntimeException e) {
            if (e instanceof CancellationException) throw e;
            if (cancelled) throw new CancellationException();
            throw new Failure("The Anthropic API sent something unexpected. Try again.");
        } finally {
            body = null;
        }

        if ("refusal".equals(stop)) throw new Failure("The model declined this request. Try rewording it.");
        if ("max_tokens".equals(stop)) throw new Failure("The design was too long and got cut off. Try a smaller area or a simpler request"
                + (maxTokens < MAX_TOKENS ? ", or raise the token limit in Settings." : "."));
        Design design;
        try {
            design = Design.fromJson(JsonParser.parseString(out.toString()).getAsJsonObject());
        } catch (RuntimeException e) {
            throw new Failure("The model returned a design in the wrong format. Try again.");
        }
        Design.Clean clean = design.sanitize(req.w(), req.h(), req.d());
        return new Result(clean.design(), clean.dropped(), input, output, model.isEmpty() ? MODEL : model);
    }

    private static String str(JsonObject o, String k) {
        JsonElement e = o == null ? null : o.get(k);
        return e == null || e.isJsonNull() ? "" : e.getAsString();
    }

    private static long num(JsonObject o, String k, long fallback) {
        JsonElement e = o.get(k);
        return e == null || e.isJsonNull() ? fallback : e.getAsLong();
    }

    private static boolean retryable(int status) {
        return status == 408 || status == 409 || status == 429 || status >= 500;
    }

    private static Long seconds(String v) {
        try {
            return (long) Math.ceil(Double.parseDouble(v.trim()));
        } catch (NumberFormatException e) {
            return 2L;
        }
    }

    private void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new CancellationException();
        }
        if (cancelled) throw new CancellationException();
    }

    private static String readSome(InputStream in) {
        try (in) {
            byte[] b = in.readNBytes(64 * 1024);
            return new String(b, StandardCharsets.UTF_8);
        } catch (IOException e) {
            return "";
        }
    }

    private static final Pattern KEYISH = Pattern.compile("sk-ant-[A-Za-z0-9_-]+");

    /** A message for an HTTP error from the API. */
    static String friendly(int status, String body) {
        String type = "", message = "";
        try {
            JsonObject err = JsonParser.parseString(body).getAsJsonObject().getAsJsonObject("error");
            type = str(err, "type");
            message = str(err, "message");
        } catch (RuntimeException ignored) {
        }
        // Never echo anything that looks like a key back to the screen.
        Matcher m = KEYISH.matcher(message);
        message = m.replaceAll("sk-ant-…");
        if (message.length() > 300) message = message.substring(0, 300) + "…";
        if (status == 401) return "The Anthropic API key was rejected. Check it in Rusty Build It's Settings.";
        if (status == 403) return "This API key isn't allowed to do that" + (message.isEmpty() ? "." : ": " + message);
        if (status == 429) return "Rate limited by the Anthropic API" + (message.isEmpty() ? "" : ": " + message) + " Wait a moment and try again.";
        if (status == 529 || "overloaded_error".equals(type)) return "Anthropic's servers are overloaded right now. Try again in a minute.";
        if (status == 413) return "The request is too large. Try smaller or fewer reference pictures.";
        return "Anthropic API error " + status + (message.isEmpty() ? "." : ": " + message);
    }

    static String noKey() {
        return "Add your Anthropic API key first, in Rusty Build It's Settings.";
    }
}
