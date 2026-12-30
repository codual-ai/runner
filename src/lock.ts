import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { hasCode } from "./has-code.js";
import type { Owner, Slots } from "./owner.js";

const PID = /^\d+$/;
const LOCK_POLL_MS = 250;
const RECLAIM_SUFFIX = ".reclaim";
export const busyMessage = (toolName: string) =>
  `Another ${toolName} run is using the simulator. Let it finish, then try again.`;
const allSlotsBusyMessage = (toolName: string, count: number) =>
  `All ${count} ${toolName} devices are in use. Let a run finish, then try again.`;

/** Claims the tool's simulator for this process, or fails while another live run holds it. Returns the release. */
export async function lockSimulator(lockFile: string, toolName: string): Promise<() => Promise<void>> {
  const release = await tryLock(lockFile);
  if (release === undefined) throw new Error(busyMessage(toolName));
  return release;
}

/** Claims the first of `slots` no live run holds, in order, or fails while each one is held. Returns the release. */
export async function lockFreeSlot(slots: Slots): Promise<{ owner: Owner; release: () => Promise<void> }> {
  for (const owner of slots) {
    const release = await tryLock(owner.lockFile);
    if (release !== undefined) return { owner, release };
  }
  const [{ name }] = slots;
  throw new Error(slots.length === 1 ? busyMessage(name) : allSlotsBusyMessage(name, slots.length));
}

/** Takes the lock file, waiting while another run or call holds it. Returns the release. */
export async function waitForLock(lockFile: string, signal?: AbortSignal): Promise<() => Promise<void>> {
  for (;;) {
    signal?.throwIfAborted();
    const release = await tryLock(lockFile);
    if (release !== undefined) return release;
    await delay(LOCK_POLL_MS, undefined, signal === undefined ? {} : { signal });
  }
}

/** Takes the lock file unless a live process holds it, reclaiming one a dead process left. Returns the release. */
async function tryLock(lock: string): Promise<(() => Promise<void>) | undefined> {
  await mkdir(path.dirname(lock), { recursive: true });
  const release = () => rm(lock, { force: true });
  if (await claim(lock)) return release;
  const owner = await readOwner(lock);
  // Let go while we looked: only claiming again is safe, since a new holder may take it any moment.
  if (owner === "") return (await claim(lock)) ? release : undefined;
  if (PID.test(owner) && isRunning(Number(owner))) return undefined;
  await removeStaleLock(lock, owner);
  return (await claim(lock)) ? release : undefined;
}

/** Takes the lock if no one holds it. It appears with this process's id already in it, so no one reads it empty. */
async function claim(lock: string): Promise<boolean> {
  const draft = `${lock}.${randomUUID()}`;
  await writeFile(draft, String(process.pid));
  try {
    await link(draft, lock);
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) return false;
    throw error;
  } finally {
    await rm(draft, { force: true });
  }
}

/**
 * Removes the dead owner's lock while holding a second lock for reclaiming, so only one run reclaims at a time. A
 * lock can only be replaced once removed, so if it still names the dead owner under that second lock, it is safe to
 * remove; a live run's lock is never touched.
 */
export async function removeStaleLock(lock: string, deadOwner: string): Promise<void> {
  const reclaiming = `${lock}${RECLAIM_SUFFIX}`;
  if (!(await claim(reclaiming))) {
    await removeIfAbandoned(reclaiming);
    return;
  }
  try {
    if ((await readOwner(lock)) === deadOwner) await rm(lock, { force: true });
  } finally {
    await rm(reclaiming, { force: true });
  }
}

/** A reclaim lock is only taken from a run that died mid-way; a live one, however slow, keeps it. */
async function removeIfAbandoned(reclaiming: string): Promise<void> {
  const owner = await readOwner(reclaiming);
  if (PID.test(owner) && !isRunning(Number(owner))) await rm(reclaiming, { force: true });
}

/** Who holds the lock; empty if it was let go while we looked. */
async function readOwner(lock: string): Promise<string> {
  try {
    return (await readFile(lock, "utf8")).trim();
  } catch (error) {
    if (hasCode(error, "ENOENT")) return "";
    throw error;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}
