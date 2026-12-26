import { readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { busyMessage, lockFreeSlot, lockSimulator, removeStaleLock } from "../src/lock.js";
import type { Slots } from "../src/owner.js";
import { tempFolder, testOwner } from "./helpers/fake-tools.js";

const NO_SUCH_PROCESS = "2147483646";
const BUSY = busyMessage("Test");

describe("the simulator lock", () => {
  it("refuses a second run while the first holds it, naming the tool, and lets the next one in after", async () => {
    const folder = await tempFolder();
    const release = await lockSimulator(path.join(folder, "run.lock"), "Test");
    await expect(lockSimulator(path.join(folder, "run.lock"), "Test")).rejects.toThrow(
      "Another Test run is using the simulator.",
    );
    await release();
    await (await lockSimulator(path.join(folder, "run.lock"), "Test"))();
  });

  it("takes over a lock left by a run that died", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await lockSimulator(path.join(folder, "run.lock"), "Test");
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });

  it("leaves alone a lock a live run took after the old one was found stale", async () => {
    const lock = path.join(await tempFolder(), "run.lock");
    await writeFile(lock, String(process.pid));
    await removeStaleLock(lock, NO_SUCH_PROCESS);
    expect(await readFile(lock, "utf8")).toBe(String(process.pid));
  });

  it("waits while a live run reclaims, however long it takes, and clears a reclaim lock left by a dead one", async () => {
    const folder = await tempFolder();
    const reclaiming = path.join(folder, "run.lock.reclaim");
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await writeFile(reclaiming, String(process.pid));
    const longAgo = new Date(Date.now() - 60_000);
    await utimes(reclaiming, longAgo, longAgo);
    await expect(lockSimulator(path.join(folder, "run.lock"), "Test")).rejects.toThrow(BUSY);
    expect(await readFile(reclaiming, "utf8")).toBe(String(process.pid));
    await writeFile(reclaiming, NO_SUCH_PROCESS);
    await expect(lockSimulator(path.join(folder, "run.lock"), "Test")).rejects.toThrow(BUSY);
    await lockSimulator(path.join(folder, "run.lock"), "Test");
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });
});

/** `count` slots of the test owner, each with its own lock in one temporary folder. */
async function testSlots(count: number): Promise<Slots> {
  const first = await testOwner();
  const others = Array.from({ length: count - 1 }, (_, index) => ({
    ...first,
    slot: index + 2,
    lockFile: path.join(first.cacheDir, `run-${index + 2}.lock`),
  }));
  return [first, ...others];
}

describe("taking a free slot", () => {
  it("takes the first free slot in order, and the freed one again next", async () => {
    const slots = await testSlots(3);
    const first = await lockFreeSlot(slots);
    const second = await lockFreeSlot(slots);
    expect([first.owner.slot, second.owner.slot]).toEqual([1, 2]);
    await first.release();
    const next = await lockFreeSlot(slots);
    expect(next.owner.slot).toBe(1);
    await Promise.all([second.release(), next.release()]);
  });

  it("says every device is in use while each slot is held, and keeps the one-slot message", async () => {
    const two = await testSlots(2);
    const held = [await lockFreeSlot(two), await lockFreeSlot(two)];
    await expect(lockFreeSlot(two)).rejects.toThrow(
      "All 2 Test devices are in use. Let a run finish, then try again.",
    );
    await Promise.all(held.map((slot) => slot.release()));
    const one = await testSlots(1);
    const only = await lockFreeSlot(one);
    await expect(lockFreeSlot(one)).rejects.toThrow(BUSY);
    await only.release();
  });
});
