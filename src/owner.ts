import { homedir } from "node:os";
import path from "node:path";

/** The tool a runner works for, such as Constellation or Replay, and what it owns. */
export interface Owner {
  /** The tool's name, as messages show it. */
  name: string;
  /** The only simulator the runner boots, changes or shuts down. */
  simulatorName: string;
  /** The iPhone model the simulator is, such as "iPhone 17 Pro"; an iPhone 16 when not given. */
  model?: string;
  /** Where builds and the UI-test helper live. */
  cacheDir: string;
  /** Variables kept out of app builds. */
  secretVariables: readonly string[];
  /** Held while a run uses the simulator; at one place per simulator, whatever the cache folder. */
  lockFile: string;
  /** Records which simulator the runner created, so it never takes another by its name; beside the lock. */
  simulatorRecord: string;
  /** Which of the tool's devices this is, from 1; the first keeps the names it had before there were several. */
  slot: number;
  /** Where this slot's own files live, such as the screen driver's build: the cache folder itself for slot 1. */
  slotDir: string;
  /** How long the screen driver waits for the app to go quiet before and after each action, in milliseconds. */
  quietWaitMs: number;
}

/** The tool's devices to choose from, in the order they are taken: slot 1 first. */
export type Slots = readonly [Owner, ...Owner[]];

const NAME = /^[A-Za-z][A-Za-z0-9]*$/;
/** "iPhone", then its model in letters, digits, spaces and brackets, such as "iPhone SE (3rd generation)". */
const MODEL = /^iPhone [A-Za-z0-9 ()]+$/;
/** The model a runner uses when none is chosen; its simulator keeps the name it had before models could be. */
export const DEFAULT_MODEL = "iPhone 16";
/** More devices than a Mac can run at once; a bound keeps a mistyped count from making millions. */
const MAX_SLOTS = 16;
/** Long enough for most screens to finish moving, short enough that a screen that never goes quiet costs little. */
const DEFAULT_QUIET_WAIT_MS = 2_000;
/** Much shorter waits catch screens mid-move. */
const MIN_QUIET_WAIT_MS = 500;
/** A minute per wait is already longer than any screen should take to go quiet. */
const MAX_QUIET_WAIT_MS = 60_000;

/**
 * What the tool `name` owns on `model` in `slot`. Names differing only in case own the same simulator, cache and
 * lock. Each model is its own simulator; models share the tool's build cache and each slot's lock, so switching
 * models reuses builds. Each slot is its own simulator, lock and helper folder, so several runs can go at once.
 */
export function ownerFor(
  name: string,
  cacheDir: string | undefined,
  secretVariables: readonly string[] = [],
  model = DEFAULT_MODEL,
  slot = 1,
  quietWaitMs = DEFAULT_QUIET_WAIT_MS,
): Owner {
  if (!NAME.test(name)) throw new Error(`A runner's name is letters and digits, not "${name}".`);
  if (!MODEL.test(model))
    throw new Error(`A runner's model is an iPhone, such as "iPhone 17 Pro", not "${model}".`);
  checkSlotNumber(slot, "slot");
  checkQuietWait(quietWaitMs);
  const caches = path.join(homedir(), "Library", "Caches");
  const isDefault = model === DEFAULT_MODEL;
  const key = name.toLowerCase();
  const simulatorKey = isDefault ? key : [key, ...wordsOf(model)].join("-");
  const toolCache = cacheDir ?? path.join(caches, `codual-${key}`);
  return {
    name,
    simulatorName: withSlotName(isDefault ? `Codual ${name} iPhone` : `Codual ${name} ${model}`, slot),
    model,
    cacheDir: toolCache,
    secretVariables,
    lockFile: path.join(caches, "codual-runner", "locks", `${withSlotKey(key, slot)}.lock`),
    simulatorRecord: path.join(
      caches,
      "codual-runner",
      "simulators",
      `${withSlotKey(simulatorKey, slot)}.json`,
    ),
    slot,
    // Named after the tool too, since tools may share a cache folder.
    slotDir: slot === 1 ? toolCache : path.join(toolCache, "slots", withSlotKey(key, slot)),
    quietWaitMs,
  };
}

/** Slots 1 to `count` of the tool `name` on `model`, each waiting `quietWaitMs` for the app to go quiet. */
export function slotsFor(
  name: string,
  cacheDir: string | undefined,
  secretVariables: readonly string[] = [],
  model = DEFAULT_MODEL,
  count = 1,
  quietWaitMs = DEFAULT_QUIET_WAIT_MS,
): Slots {
  checkSlotNumber(count, "number of slots");
  const others = Array.from({ length: count - 1 }, (_, index) =>
    ownerFor(name, cacheDir, secretVariables, model, index + 2, quietWaitMs),
  );
  return [ownerFor(name, cacheDir, secretVariables, model, 1, quietWaitMs), ...others];
}

function checkSlotNumber(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_SLOTS)
    throw new Error(`A runner's ${what} is a whole number from 1 to ${MAX_SLOTS}, not ${value}.`);
}

function checkQuietWait(milliseconds: number): void {
  if (!Number.isInteger(milliseconds) || milliseconds < MIN_QUIET_WAIT_MS || milliseconds > MAX_QUIET_WAIT_MS)
    throw new Error(
      `A runner's quiet wait is a whole number of milliseconds from ${MIN_QUIET_WAIT_MS} to ${MAX_QUIET_WAIT_MS}, not ${milliseconds}.`,
    );
}

const wordsOf = (model: string) =>
  model
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Slot 1 keeps the name it always had; slot 2 on adds its number, such as "Codual Desktop iPhone · 2". */
const withSlotName = (name: string, slot: number) => (slot === 1 ? name : `${name} · ${slot}`);

/**
 * Slot 1 keeps the file it always had; slot 2 on adds its number, such as "desktop.slot-2". A key never has a dot, so
 * no model's key can look like another's slot.
 */
const withSlotKey = (key: string, slot: number) => (slot === 1 ? key : `${key}.slot-${slot}`);
