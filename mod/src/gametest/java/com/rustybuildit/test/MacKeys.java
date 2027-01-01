package com.rustybuildit.test;

import net.minecraft.client.Minecraft;
import org.lwjgl.glfw.GLFWNativeCocoa;
import org.lwjgl.system.JNI;
import org.lwjgl.system.macosx.MacOSXLibrary;
import org.lwjgl.system.macosx.ObjCRuntime;

/**
 * Presses real keys in the self-test's own window: hands key events straight to GLFW's view, so
 * modifiers, key bindings and screens all see them as typed. Nothing reaches other apps. Mac only.
 */
final class MacKeys {
    static final int X = 7, C = 8, V = 9, Z = 6, Y = 16, D = 2, BACKSPACE = 51, DELETE = 117;
    private static final int CMD_KEY = 55, SHIFT_KEY = 56;
    private static final long CMD = 0x100008, SHIFT = 0x20002;
    private static final MacOSXLibrary CG = MacOSXLibrary.create("/System/Library/Frameworks/CoreGraphics.framework");
    private static final long SEND = ObjCRuntime.getLibrary().getFunctionAddress("objc_msgSend");

    static void down(int key, boolean cmd, boolean shift) {
        if (shift) event("flagsChanged:", SHIFT_KEY, true, SHIFT);
        if (cmd) event("flagsChanged:", CMD_KEY, true, CMD | (shift ? SHIFT : 0));
        event("keyDown:", key, true, (cmd ? CMD : 0) | (shift ? SHIFT : 0));
    }

    static void up(int key, boolean cmd, boolean shift) {
        event("keyUp:", key, false, (cmd ? CMD : 0) | (shift ? SHIFT : 0));
        if (cmd) event("flagsChanged:", CMD_KEY, false, shift ? SHIFT : 0);
        if (shift) event("flagsChanged:", SHIFT_KEY, false, 0);
    }

    /** Holds or lets go of Alt (Option). */
    static void alt(boolean down) {
        event("flagsChanged:", 58, down, down ? 0x80020 : 0);
    }

    private static void event(String method, int key, boolean down, long flags) {
        long cg = JNI.invokePPPP(0L, key, down ? 1 : 0, CG.getFunctionAddress("CGEventCreateKeyboardEvent"));
        if (method.startsWith("flags")) JNI.invokePPV(cg, 12L, CG.getFunctionAddress("CGEventSetType"));
        JNI.invokePPV(cg, flags, CG.getFunctionAddress("CGEventSetFlags"));
        long ns = JNI.invokePPPP(ObjCRuntime.objc_getClass("NSEvent"), ObjCRuntime.sel_registerName("eventWithCGEvent:"), cg, SEND);
        long window = GLFWNativeCocoa.glfwGetCocoaWindow(Minecraft.getInstance().getWindow().getWindow());
        long view = JNI.invokePPP(window, ObjCRuntime.sel_registerName("contentView"), SEND);
        JNI.invokePPPV(view, ObjCRuntime.sel_registerName(method), ns, SEND);
    }

    private MacKeys() {}
}
