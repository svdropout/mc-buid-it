package com.rustybuildit.client;

import com.rustybuildit.ai.DesignRequest;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.MemoryCacheImageOutputStream;

/**
 * Reference pictures for AI Fill: read a JPG or PNG and make two copies, one scaled to send to
 * Opus (longest side 1568) and a smaller one kept with the plan in the library (768), as the
 * website does. (Minecraft runs AWT headless, which image scaling and encoding work in.)
 */
final class RefImages {
    record Ref(String name, DesignRequest.Image send, DesignRequest.Image keep) {}

    private static final long MAX_FILE = 40L * 1024 * 1024;

    static Ref load(Path file) throws IOException {
        String name = file.getFileName().toString();
        if (Files.size(file) > MAX_FILE) throw new IOException(name + " is too big (over 40 MB).");
        BufferedImage img = ImageIO.read(file.toFile());
        if (img == null) throw new IOException(name + " isn't a JPG or PNG picture.");
        DesignRequest.Image send = encode(img, DesignRequest.MAX_EDGE, DesignRequest.MAX_CHARS);
        DesignRequest.Image keep = encode(img, DesignRequest.KEEP_EDGE, DesignRequest.KEEP_CHARS);
        if (send == null || keep == null) throw new IOException(name + " is too detailed to send, even scaled down.");
        return new Ref(name, send, keep);
    }

    /** Scaled to fit `edge`; PNG when it has see-through parts, else JPEG; null if it won't fit `maxChars`. */
    private static DesignRequest.Image encode(BufferedImage src, int edge, int maxChars) throws IOException {
        double scale = Math.min(1.0, (double) edge / Math.max(src.getWidth(), src.getHeight()));
        int w = Math.max(1, (int) Math.round(src.getWidth() * scale)), h = Math.max(1, (int) Math.round(src.getHeight() * scale));
        boolean alpha = src.getColorModel().hasAlpha();
        if (alpha) {
            BufferedImage out = draw(src, w, h, BufferedImage.TYPE_INT_ARGB);
            String png = png(out);
            if (png.length() <= maxChars) return new DesignRequest.Image("image/png", png);
        }
        BufferedImage rgb = draw(src, w, h, BufferedImage.TYPE_INT_RGB);
        for (float q : new float[] {0.9f, 0.75f, 0.6f}) {
            String jpg = jpeg(rgb, q);
            if (jpg.length() <= maxChars) return new DesignRequest.Image("image/jpeg", jpg);
        }
        return null;
    }

    private static BufferedImage draw(BufferedImage src, int w, int h, int type) {
        BufferedImage out = new BufferedImage(w, h, type);
        Graphics2D g = out.createGraphics();
        try {
            if (type == BufferedImage.TYPE_INT_RGB) {
                g.setColor(java.awt.Color.WHITE); // see-through parts become white, not black
                g.fillRect(0, 0, w, h);
            }
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(src, 0, 0, w, h, null);
        } finally {
            g.dispose();
        }
        return out;
    }

    private static String png(BufferedImage img) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (!ImageIO.write(img, "png", b)) throw new IOException("No PNG writer.");
        return Base64.getEncoder().encodeToString(b.toByteArray());
    }

    private static String jpeg(BufferedImage img, float quality) throws IOException {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        try (MemoryCacheImageOutputStream out = new MemoryCacheImageOutputStream(b)) {
            writer.setOutput(out);
            ImageWriteParam p = writer.getDefaultWriteParam();
            p.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            p.setCompressionQuality(quality);
            writer.write(null, new IIOImage(img, null, null), p);
        } finally {
            writer.dispose();
        }
        return Base64.getEncoder().encodeToString(b.toByteArray());
    }

    private RefImages() {}
}
