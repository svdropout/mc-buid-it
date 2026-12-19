package com.mcbuildit.client;

import com.mcbuildit.ClientConfig;
import java.io.IOException;
import net.minecraft.ChatFormatting;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.CycleButton;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.Style;
import net.minecraft.util.FormattedCharSequence;

/** MC Build It settings, opened from the Mods list ("Config"). Looks like vanilla's Options screens. */
public final class SettingsScreen extends Screen {
    private static final int W = 310;
    private final Screen parent;
    private EditBox keyBox;
    private Component status = Component.empty();

    public SettingsScreen(Screen parent) {
        super(Component.translatable("mcbuildit.settings.title"));
        this.parent = parent;
    }

    @Override
    protected void init() {
        int x = (width - W) / 2, y = 40;

        addRenderableWidget(CycleButton.onOffBuilder(ClientConfig.SHOW_INFO.get())
                .create(x, y, 150, 20, Component.translatable("mcbuildit.settings.info"), (b, v) -> {
                    ClientConfig.SHOW_INFO.set(v);
                    ClientConfig.SPEC.save();
                }));
        addRenderableWidget(CycleButton.onOffBuilder(ClientConfig.SHOW_MAP.get())
                .withTooltip(v -> net.minecraft.client.gui.components.Tooltip.create(Component.translatable("mcbuildit.settings.map.tip")))
                .create(x + 160, y, 150, 20, Component.translatable("mcbuildit.settings.map"), (b, v) -> {
                    ClientConfig.SHOW_MAP.set(v);
                    ClientConfig.SPEC.save();
                }));

        y += 56;
        keyBox = new EditBox(font, x, y, W, 20, Component.translatable("mcbuildit.settings.key"));
        keyBox.setMaxLength(256);
        keyBox.setHint(Component.translatable("mcbuildit.settings.key.hint").withStyle(ChatFormatting.DARK_GRAY));
        // Never show the key on screen: every character is drawn as a dot.
        keyBox.setFormatter((text, start) -> FormattedCharSequence.forward("•".repeat(text.length()), Style.EMPTY));
        addRenderableWidget(keyBox);

        y += 26;
        addRenderableWidget(Button.builder(Component.translatable("mcbuildit.settings.key.save"), b -> saveKey())
                .bounds(x, y, 150, 20).build());
        addRenderableWidget(Button.builder(Component.translatable("mcbuildit.settings.key.remove"), b -> removeKey())
                .bounds(x + 160, y, 150, 20).build());

        addRenderableWidget(Button.builder(Component.translatable("gui.done"), b -> onClose())
                .bounds((width - 200) / 2, height - 28, 200, 20).build());
    }

    private void saveKey() {
        String k = keyBox.getValue().trim();
        if (k.isEmpty()) {
            status = Component.translatable("mcbuildit.settings.key.empty").withStyle(ChatFormatting.RED);
            return;
        }
        try {
            ApiKeyStore.save(k);
            keyBox.setValue("");
            status = Component.translatable("mcbuildit.settings.key.saved").withStyle(ChatFormatting.GREEN);
        } catch (IOException e) {
            status = Component.translatable("mcbuildit.settings.key.error").withStyle(ChatFormatting.RED);
        }
    }

    private void removeKey() {
        try {
            ApiKeyStore.remove();
            status = Component.translatable("mcbuildit.settings.key.removed");
        } catch (IOException e) {
            status = Component.translatable("mcbuildit.settings.key.error").withStyle(ChatFormatting.RED);
        }
    }

    @Override
    public void render(GuiGraphics g, int mx, int my, float pt) {
        super.render(g, mx, my, pt);
        int x = (width - W) / 2;
        g.drawCenteredString(font, title, width / 2, 15, 0xFFFFFF);
        g.drawString(font, Component.translatable("mcbuildit.settings.panels"), x, 28, 0xA0A0A0);

        g.drawString(font, Component.translatable("mcbuildit.settings.key"), x, 84, 0xFFFFFF);
        Component current = switch (ApiKeyStore.source()) {
            case SAVED -> Component.translatable("mcbuildit.settings.key.current", ApiKeyStore.masked());
            case ENVIRONMENT -> Component.translatable("mcbuildit.settings.key.env", ApiKeyStore.masked());
            case NONE -> Component.translatable("mcbuildit.settings.key.none");
        };
        int y = 148;
        g.drawString(font, current, x, y, 0xA0A0A0);
        if (!status.getString().isEmpty()) g.drawString(font, status, x, y + 12, 0xFFFFFF);
        y += 30;
        for (FormattedCharSequence line : font.split(Component.translatable("mcbuildit.settings.key.about",
                ApiKeyStore.location().toString()), W)) {
            g.drawString(font, line, x, y, 0x808080);
            y += 10;
        }
    }

    @Override
    public void onClose() {
        minecraft.setScreen(parent);
    }
}
