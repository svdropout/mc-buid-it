package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mcbuildit.McBuildIt;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientPlayerNetworkEvent;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterGuiLayersEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;
import net.neoforged.neoforge.client.gui.IConfigScreenFactory;
import net.neoforged.neoforge.common.NeoForge;
import org.lwjgl.glfw.GLFW;

/** Client-only setup: the B key, the HUD panels and the settings screen. */
@Mod(value = McBuildIt.MOD_ID, dist = Dist.CLIENT)
public final class McBuildItClient {
    public static final KeyMapping OPEN = new KeyMapping("key.mcbuildit.open",
            InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_B, "key.categories.mcbuildit");

    public McBuildItClient(IEventBus modBus, ModContainer container) {
        container.registerExtensionPoint(IConfigScreenFactory.class, (mod, parent) -> new SettingsScreen(parent));
        modBus.addListener((RegisterKeyMappingsEvent e) -> e.register(OPEN));
        modBus.addListener((RegisterGuiLayersEvent e) -> e.registerAboveAll(McBuildIt.id("info"), InfoHud::render));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Pre e) -> BuildInput.preTick(Minecraft.getInstance()));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> onTick());
        NeoForge.EVENT_BUS.addListener(BuildInput::onMovementInput);
        NeoForge.EVENT_BUS.addListener(SelectionRenderer::render);
        NeoForge.EVENT_BUS.addListener((ClientPlayerNetworkEvent.LoggingOut e) -> {
            ClientState.setBuildMode(false);
            ClientBuild.reset();
        });
        ClientState.editResults = ClientBuild::onResult;
    }

    private static void onTick() {
        Minecraft mc = Minecraft.getInstance();
        InfoHud.tick(mc);
        while (OPEN.consumeClick()) {
            if (mc.player == null) continue;
            if (ClientState.buildMode()) mc.setScreen(new BuildScreen());
            else mc.player.displayClientMessage(Component.translatable("mcbuildit.not_building"), true);
        }
    }
}
