package com.mcbuildit.client;

import com.mcbuildit.ClientState;
import com.mcbuildit.McBuildIt;
import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.KeyMapping;
import net.minecraft.core.BlockPos;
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

    /** The slowest Build mode flying gets (10% of normal), so scrolling can't leave you unable to move. */
    public static final float MIN_FLY_SPEED = 0.005f;

    /** Switches the sizing keys between changing the size and moving the corner. */
    public static final KeyMapping NUMPAD_MODE = key("numpad_mode", GLFW.GLFW_KEY_KP_1);

    private static KeyMapping key(String name, int glfw) {
        return new KeyMapping("key.mcbuildit." + name, InputConstants.Type.KEYSYM, glfw, "key.categories.mcbuildit");
    }

    /** Resizes (or moves the corner) for RESIZE[i]; Shift makes it 5 at a time. */
    static void resize(int i) {
        int delta = (i % 2 == 0 ? 1 : -1) * (Screen.hasShiftDown() ? 5 : 1);
        if (ClientBuild.numpadMovesCorner) ClientBuild.moveCorner(i / 2, delta);
        else ClientBuild.resize(i / 2, delta);
        Minecraft mc = Minecraft.getInstance();
        if (mc.player != null && ClientBuild.selection != null && !(mc.screen instanceof BuildScreen)) {
            BlockPos c = ClientBuild.anchorOf(ClientBuild.selection, ClientBuild.facing);
            mc.player.displayClientMessage(Component.literal(ClientBuild.numpadMovesCorner
                    ? "Corner " + c.getX() + " " + c.getY() + " " + c.getZ() : ClientBuild.sizeText()), true);
        }
    }

    static void toggleNumpad() {
        ClientBuild.numpadMovesCorner = !ClientBuild.numpadMovesCorner;
        ClientBuild.onChange.run();
        Minecraft mc = Minecraft.getInstance();
        if (mc.player != null && !(mc.screen instanceof BuildScreen)) {
            mc.player.displayClientMessage(Component.literal(numpadModeText()), true);
        }
    }

    public static String numpadModeText() {
        return "Sizing keys " + (ClientBuild.numpadMovesCorner ? "move the corner" : "change the size")
                + " (" + keyName(NUMPAD_MODE) + " switches)";
    }

    /** A key's name as shown in Controls, with "Numpad" added for keypad keys (vanilla shows just "7"). */
    public static String keyName(KeyMapping k) {
        String n = k.getTranslatedKeyMessage().getString();
        InputConstants.Key key = k.getKey();
        boolean pad = key.getType() == InputConstants.Type.KEYSYM && key.getValue() >= GLFW.GLFW_KEY_KP_0 && key.getValue() <= GLFW.GLFW_KEY_KP_EQUAL;
        return pad && !n.toLowerCase(java.util.Locale.ROOT).contains("pad") ? "Numpad " + n : n;
    }

    /** For the open panel: a key press that is a sizing key. */
    static boolean resizeKey(int key, int scan) {
        if (NUMPAD_MODE.matches(key, scan)) {
            toggleNumpad();
            return true;
        }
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
            e.register(NUMPAD_MODE);
        });
        modBus.addListener((RegisterGuiLayersEvent e) -> e.registerAboveAll(McBuildIt.id("info"), InfoHud::render));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Pre e) -> BuildInput.preTick(Minecraft.getInstance()));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> onTick());
        NeoForge.EVENT_BUS.addListener(SelectionRenderer::render);
        NeoForge.EVENT_BUS.addListener(BlockOutlines::render);
        NeoForge.EVENT_BUS.addListener((ClientPlayerNetworkEvent.LoggingOut e) -> {
            ClientState.setBuildMode(false);
            ClientBuild.reset();
        });
        ClientState.editResults = ClientBuild::onResult;
    }

    private static void onTick() {
        Minecraft mc = Minecraft.getInstance();
        if (ClientState.buildMode() && mc.player != null && mc.player.getAbilities().getFlyingSpeed() < MIN_FLY_SPEED) {
            mc.player.getAbilities().setFlyingSpeed(MIN_FLY_SPEED);
        }
        InfoHud.tick(mc);
        BlockOutlines.tick(mc);
        for (int i = 0; i < RESIZE.length; i++) {
            while (RESIZE[i].consumeClick()) {
                if (ClientState.buildMode()) resize(i);
            }
        }
        while (NUMPAD_MODE.consumeClick()) {
            if (ClientState.buildMode()) toggleNumpad();
        }
        while (OPEN.consumeClick()) {
            if (mc.player == null) continue;
            if (ClientState.buildMode()) mc.setScreen(new BuildScreen());
            else mc.player.displayClientMessage(Component.translatable("mcbuildit.not_building"), true);
        }
    }
}
