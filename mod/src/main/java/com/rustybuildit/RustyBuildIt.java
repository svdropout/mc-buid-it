package com.rustybuildit;

import com.mojang.logging.LogUtils;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.config.ModConfig;
import net.neoforged.neoforge.common.NeoForge;
import org.slf4j.Logger;

/** Rusty Build It: common (both sides) entry point. Client-only setup is in client.RustyBuildItClient. */
@Mod(RustyBuildIt.MOD_ID)
public final class RustyBuildIt {
    public static final String MOD_ID = "rustybuildit";
    public static final Logger LOG = LogUtils.getLogger();

    public RustyBuildIt(IEventBus modBus, ModContainer container) {
        BuildMode.ATTACHMENTS.register(modBus);
        modBus.addListener(Network::register);
        OldName.copyConfig(net.neoforged.fml.loading.FMLPaths.CONFIGDIR.get());
        container.registerConfig(ModConfig.Type.CLIENT, ClientConfig.SPEC);
        NeoForge.EVENT_BUS.register(BuildModeEvents.class);
        NeoForge.EVENT_BUS.addListener(com.rustybuildit.places.Places::onChunkLoad);
        NeoForge.EVENT_BUS.addListener(com.rustybuildit.places.Places::onServerTick);
    }

    public static ResourceLocation id(String path) {
        return ResourceLocation.fromNamespaceAndPath(MOD_ID, path);
    }
}
