package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mcbuildit.McBuildIt;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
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

    /** Selection sizing: width, height, depth, each +/−. Numpad by default; rebindable. */
    public static final KeyMapping[] RESIZE = {
        key("width_plus", GLFW.GLFW_KEY_KP_7), key("width_minus", GLFW.GLFW_KEY_KP_4),
        key("height_plus", GLFW.GLFW_KEY_KP_8), key("height_minus", GLFW.GLFW_KEY_KP_5),
        key("depth_plus", GLFW.GLFW_KEY_KP_9), key("depth_minus", GLFW.GLFW_KEY_KP_6),
    };

    private static KeyMapping key(String name, int glfw) {
        return new KeyMapping("key.mcbuildit." + name, InputConstants.Type.KEYSYM, glfw, "key.categories.mcbuildit");
    }

    /** Resizes for RESIZE[i]; Shift makes it 5 at a time. */
    static void resize(int i) {
        ClientBuild.resize(i / 2, (i % 2 == 0 ? 1 : -1) * (Screen.hasShiftDown() ? 5 : 1));
        Minecraft mc = Minecraft.getInstance();
        if (mc.player != null && ClientBuild.selection != null && !(mc.screen instanceof BuildScreen)) {
            mc.player.displayClientMessage(Component.literal(ClientBuild.sizeText()), true);
        }
    }

    /** For the open panel: a key press that is a sizing key. */
    static boolean resizeKey(int key, int scan) {
        for (int i = 0; i < RESIZE.length; i++) {
            if (RESIZE[i].matches(key, scan)) {
                resize(i);
                return true;
            }
        }
        return false;
    }

    public McBuildItClient(IEventBus modBus, ModContainer container) {
        container.registerExtensionPoint(IConfigScreenFactory.class, (mod, parent) -> new SettingsScreen(parent));
        modBus.addListener((RegisterKeyMappingsEvent e) -> {
            e.register(OPEN);
            for (KeyMapping k : RESIZE) e.register(k);
        });
        modBus.addListener((RegisterGuiLayersEvent e) -> e.registerAboveAll(McBuildIt.id("info"), InfoHud::render));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Pre e) -> BuildInput.preTick(Minecraft.getInstance()));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> onTick());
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
        for (int i = 0; i < RESIZE.length; i++) {
            while (RESIZE[i].consumeClick()) {
                if (ClientState.buildMode()) resize(i);
            }
        }
        while (OPEN.consumeClick()) {
            if (mc.player == null) continue;
            if (ClientState.buildMode()) mc.setScreen(new BuildScreen());
            else mc.player.displayClientMessage(Component.translatable("mcbuildit.not_building"), true);
        }
    }
}
