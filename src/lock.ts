import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const LOCK_FILE = "run.lock";
const PID = /^\d+$/;
export const BUSY_MESSAGE =
  "Another Constellation run is using the simulator. Let it finish, then try again.";

/** Claims Constellation's simulator for this process, or fails while another live run holds it. Returns the release. */
export async function lockSimulator(folder: string): Promise<() => Promise<void>> {
  await mkdir(folder, { recursive: true });
  const lock = path.join(folder, LOCK_FILE);
  const release = () => rm(lock, { force: true });
  if (await claim(lock)) return release;
  const owner = await readOwner(lock);
  if (PID.test(owner) && isRunning(Number(owner))) throw new Error(BUSY_MESSAGE);
  await removeStaleLock(lock, owner);
  if (await claim(lock)) return release;
  throw new Error(BUSY_MESSAGE);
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

/** Moves the dead owner's lock aside; if another run took the lock in the meantime, puts theirs back. */
async function removeStaleLock(lock: string, deadOwner: string): Promise<void> {
  const aside = `${lock}.stale.${randomUUID()}`;
  try {
    await rename(lock, aside);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return;
    throw error;
  }
  const moved = (await readFile(aside, "utf8")).trim();
  if (moved !== deadOwner) await putBack(aside, lock);
  await rm(aside, { force: true });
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

async function putBack(aside: string, lock: string): Promise<void> {
  try {
    await link(aside, lock);
  } catch (error) {
    // Someone claimed the lock again while it was aside; theirs stands.
    if (!hasCode(error, "EEXIST")) throw error;
  }
}

const hasCode = (error: unknown, code: string) =>
  error instanceof Error && "code" in error && error.code === code;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, "EPERM");
  }
}
