/** A finger touching the screen, moving on it, or lifting. */
export type TouchPhase = "down" | "move" | "up";

/** A key or button going down or coming up. */
export type PressPhase = "down" | "up";

/** A place on screen as a fraction of its width and height from the top left, each 0 to 1. */
export interface ScreenFraction {
  x: number;
  y: number;
}

/** Fingers, keys and buttons on the device, sent the way a person's hands would be, without waiting for the app. */
export interface DeviceInput {
  /** The screen's size in points, held upright; a landscape app's points don't match it. */
  readonly screenSize: { width: number; height: number };
  /** False once it stopped, or the program sending input ended. */
  isRunning(): boolean;
  /** Puts a finger down, moves it or lifts it at `at`, with a second finger at `second` for a pinch or twist. */
  touch(phase: TouchPhase, at: ScreenFraction, second?: ScreenFraction): Promise<void>;
  /** Sends one key going down or coming up, by its USB HID usage, such as 40 for Return. */
  sendKey(usage: number, phase: PressPhase): Promise<void>;
  /** Presses and releases the Home button. */
  pressHome(): Promise<void>;
  /** Enters `text` as a person would: typed when a US keyboard can type it, else pasted. */
  enterText(text: string): Promise<void>;
  /** Stops sending input. Safe to call more than once. */
  stop(): Promise<void>;
}
