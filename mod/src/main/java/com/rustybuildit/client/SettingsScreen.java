package com.rustybuildit.client;

import com.rustybuildit.ClientConfig;
import com.rustybuildit.ai.OpusDesigner;
import java.io.IOException;
import net.minecraft.ChatFormatting;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.CycleButton;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.components.Tooltip;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;
import net.minecraft.util.FormattedCharSequence;

/** Rusty Build It settings, opened from the Mods list ("Config"). Looks like vanilla's Options screens. */
public final class SettingsScreen extends Screen {
    private static final int W = 310;
    private final Screen parent;
    private EditBox keyBox;
    private Component status = Component.empty();

    public SettingsScreen(Screen parent) {
        super(Component.translatable("rustybuildit.settings.title"));
        this.parent = parent;
    }

    @Override
    protected void init() {
        int x = (width - W) / 2, y = 40;

        addRenderableWidget(CycleButton.onOffBuilder(ClientConfig.SHOW_INFO.get())
                .create(x + (W - 150) / 2, y, 150, 20, Component.translatable("rustybuildit.settings.info"), (b, v) -> {
                    ClientConfig.SHOW_INFO.set(v);
                    ClientConfig.SPEC.save();
                }));

        y += 38;
        addRenderableWidget(CycleButton.<OpusDesigner.Effort>builder(v -> Component.translatable(v == OpusDesigner.Effort.HIGH
                        ? "rustybuildit.settings.ai.high" : "rustybuildit.settings.ai.medium"))
                .withValues(OpusDesigner.Effort.values()).withInitialValue(ClientConfig.AI_EFFORT.get())
                .withTooltip(v -> Tooltip.create(Component.translatable("rustybuildit.settings.ai.thinking.about")))
                .create(x, y, 150, 20, Component.translatable("rustybuildit.settings.ai.thinking"), (b, v) -> {
                    ClientConfig.AI_EFFORT.set(v);
                    ClientConfig.SPEC.save();
                }));
        addRenderableWidget(CycleButton.<Integer>builder(v -> Component.literal(String.format(java.util.Locale.ROOT, "%,d", v)))
                .withValues(OpusDesigner.TOKEN_LIMITS).withInitialValue(ClientConfig.AI_MAX_TOKENS.get())
                .withTooltip(v -> Tooltip.create(Component.translatable("rustybuildit.settings.ai.tokens.about")))
                .create(x + 160, y, 150, 20, Component.translatable("rustybuildit.settings.ai.tokens"), (b, v) -> {
                    ClientConfig.AI_MAX_TOKENS.set(v);
                    ClientConfig.SPEC.save();
                }));

        y += 52;
        keyBox = new EditBox(font, x, y, W, 20, Component.translatable("rustybuildit.settings.key"));
        keyBox.setMaxLength(256);
        keyBox.setHint(Component.translatable("rustybuildit.settings.key.hint").withStyle(ChatFormatting.DARK_GRAY));
        // Never show the key on screen: every character is drawn as a dot.
        keyBox.setFormatter((text, start) -> FormattedCharSequence.forward("•".repeat(text.length()), Style.EMPTY));
        keyBox.setTooltip(Tooltip.create(about()));
        addRenderableWidget(keyBox);

        y += 26;
        addRenderableWidget(Button.builder(Component.translatable("rustybuildit.settings.key.save"), b -> saveKey())
                .bounds(x, y, 150, 20).build());
        addRenderableWidget(Button.builder(Component.translatable("rustybuildit.settings.key.remove"), b -> removeKey())
                .bounds(x + 160, y, 150, 20).build());

        addRenderableWidget(Button.builder(Component.translatable("gui.done"), b -> onClose())
                .bounds((width - 200) / 2, height - 28, 200, 20).build());
    }

    private static Component about() {
        return Component.translatable("rustybuildit.settings.key.about", ApiKeyStore.location().toString());
    }

    private void saveKey() {
        String k = keyBox.getValue().trim();
        if (k.isEmpty()) {
            status = Component.translatable("rustybuildit.settings.key.empty").withStyle(ChatFormatting.RED);
            return;
        }
        try {
            ApiKeyStore.save(k);
            keyBox.setValue("");
            status = Component.translatable("rustybuildit.settings.key.saved").withStyle(ChatFormatting.GREEN);
        } catch (IOException e) {
            status = Component.translatable("rustybuildit.settings.key.error").withStyle(ChatFormatting.RED);
        }
    }

    private void removeKey() {
        try {
            ApiKeyStore.remove();
            status = Component.translatable("rustybuildit.settings.key.removed");
        } catch (IOException e) {
            status = Component.translatable("rustybuildit.settings.key.error").withStyle(ChatFormatting.RED);
        }
    }

    @Override
    public void render(GuiGraphics g, int mx, int my, float pt) {
        super.render(g, mx, my, pt);
        int x = (width - W) / 2;
        g.drawCenteredString(font, title, width / 2, 15, 0xFFFFFF);
        g.drawString(font, Component.translatable("rustybuildit.settings.panels"), x, 28, 0xA0A0A0);

        g.drawString(font, Component.translatable("rustybuildit.settings.ai"), x, 66, 0xA0A0A0);
        g.drawString(font, Component.translatable("rustybuildit.settings.ai.cost", OpusDesigner.maxCost(ClientConfig.AI_MAX_TOKENS.get())),
                x, 102, 0x808080);
        g.drawString(font, Component.translatable("rustybuildit.settings.key"), x, 118, 0xFFFFFF);
        Component current = switch (ApiKeyStore.source()) {
            case SAVED -> Component.translatable("rustybuildit.settings.key.current", ApiKeyStore.masked());
            case ENVIRONMENT -> Component.translatable("rustybuildit.settings.key.env", ApiKeyStore.masked());
            case NONE -> Component.translatable("rustybuildit.settings.key.none");
        };
        int y = 181;
        g.drawString(font, current, x, y, 0xA0A0A0);
        if (!status.getString().isEmpty()) g.drawString(font, status, x, y + 12, 0xFFFFFF);
        y += 28;
        // On a small window there's no room above Done; the key box's tooltip says the same.
        var lines = font.split(about(), W);
        if (y + lines.size() * 10 > height - 32) return;
        for (FormattedCharSequence line : lines) {
            g.drawString(font, line, x, y, 0x808080);
            y += 10;
        }
    }

    @Override
    public void onClose() {
        minecraft.setScreen(parent);
    }
}
