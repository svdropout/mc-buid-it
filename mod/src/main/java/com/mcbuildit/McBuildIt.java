package com.mcbuildit;

import com.mojang.logging.LogUtils;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.config.ModConfig;
import net.neoforged.neoforge.common.NeoForge;
import org.slf4j.Logger;

/** MC Build It: common (both sides) entry point. Client-only setup is in client.McBuildItClient. */
@Mod(McBuildIt.MOD_ID)
public final class McBuildIt {
    public static final String MOD_ID = "mcbuildit";
    public static final Logger LOG = LogUtils.getLogger();

    public McBuildIt(IEventBus modBus, ModContainer container) {
        BuildMode.ATTACHMENTS.register(modBus);
        modBus.addListener(Network::register);
        container.registerConfig(ModConfig.Type.CLIENT, ClientConfig.SPEC);
        NeoForge.EVENT_BUS.register(BuildModeEvents.class);
        NeoForge.EVENT_BUS.addListener(com.mcbuildit.places.Places::onChunkLoad);
        NeoForge.EVENT_BUS.addListener(com.mcbuildit.places.Places::onServerTick);
    }

    public static ResourceLocation id(String path) {
        return ResourceLocation.fromNamespaceAndPath(MOD_ID, path);
    }
}
