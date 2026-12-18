import type { DeviceInput } from "../../src/device-input.js";

/**
 * Input on a 400 by 800 point screen that records what it would send: each touch as "touch <phase> <x> <y> [<x2>
 * <y2>]", and each key, Home press and text. `stop` runs `onStop`.
 */
export function fakeInput(sent: string[], onStop: () => Promise<void> = async () => undefined): DeviceInput {
  return {
    screenSize: { width: 400, height: 800 },
    isRunning: () => true,
    touch: async (phase, at, second) =>
      void sent.push(["touch", phase, at.x, at.y, ...(second ? [second.x, second.y] : [])].join(" ")),
    sendKey: async (usage, phase) => void sent.push(`key ${usage} ${phase}`),
    pressHome: async () => void sent.push("home"),
    enterText: async (text) => void sent.push(`text ${text}`),
    stop: onStop,
  };
}
