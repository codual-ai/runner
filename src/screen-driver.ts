import type { Device } from "./device.js";
import { centerOf, findElement, type Point, type ScreenElement } from "./screen.js";

/** Reads and drives the app on screen, kept open between requests; one per device hold. */
export interface ScreenDriver {
  /** The accessibility tree of what is on screen. */
  describeScreen(): Promise<ScreenElement[]>;
  /** Taps a point on screen, in points from the top left. */
  tap(x: number, y: number): Promise<void>;
  /** Presses at `from` and drags to `to`, in points from the top left. */
  swipe(from: Point, to: Point): Promise<void>;
  /** Types into the focused field; fails when nothing has keyboard focus. */
  typeText(text: string): Promise<void>;
  /** Ends the driver. */
  stop(): Promise<void>;
}

/** A driver built ahead, so it can build beside the app, then started against each launched app. */
export interface PreparedDriver {
  start(device: Device, appId: string, signal?: AbortSignal): Promise<ScreenDriver>;
}

/** A screen driver that can also tap an element by its id or label. */
export interface Helper extends ScreenDriver {
  /** Taps the one element whose accessibility id or label is `target`. */
  tapElement(target: string): Promise<void>;
}

/** The driver plus `tapElement`, which finds the element on screen and taps its center. */
export function withTapElement(driver: ScreenDriver): Helper {
  return {
    ...driver,
    async tapElement(target) {
      const { x, y } = centerOf(findElement(await driver.describeScreen(), target));
      await driver.tap(x, y);
    },
  };
}
