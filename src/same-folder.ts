import { type FileHandle, lstat, open, readdir, readlink } from "node:fs/promises";
import path from "node:path";

const CHUNK_BYTES = 1024 * 1024;
/** How many files are compared at once: enough to keep the disk busy, few enough to keep memory small. */
const FILES_AT_ONCE = 8;

interface Entry {
  /** Its path inside the folder. */
  name: string;
  kind: "file" | "folder" | "link" | "other";
}

/**
 * Whether two folders hold the very same things: the same paths, each file with the same bytes and the same right to
 * run, each link to the same target. A folder that can't be read is never the same.
 */
export async function isSameFolder(first: string, second: string): Promise<boolean> {
  try {
    const [firstEntries, secondEntries] = await Promise.all([entriesIn(first), entriesIn(second)]);
    if (!isSameList(firstEntries, secondEntries)) return false;
    for (let start = 0; start < firstEntries.length; start += FILES_AT_ONCE) {
      const batch = firstEntries.slice(start, start + FILES_AT_ONCE);
      const same = await Promise.all(
        batch.map(({ name, kind }) => isSameEntry(path.join(first, name), path.join(second, name), kind)),
      );
      if (same.includes(false)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Everything inside `folder`, sorted by path. */
async function entriesIn(folder: string): Promise<Entry[]> {
  const found = await readdir(folder, { recursive: true, withFileTypes: true });
  const entries = found.map((dirent): Entry => {
    const name = path.relative(folder, path.join(dirent.parentPath, dirent.name));
    if (dirent.isFile()) return { name, kind: "file" };
    if (dirent.isDirectory()) return { name, kind: "folder" };
    if (dirent.isSymbolicLink()) return { name, kind: "link" };
    return { name, kind: "other" };
  });
  return entries.sort((left, right) => left.name.localeCompare(right.name));
}

const isSameList = (first: readonly Entry[], second: readonly Entry[]) =>
  first.length === second.length &&
  first.every((entry, index) => entry.name === second[index]?.name && entry.kind === second[index]?.kind);

async function isSameEntry(first: string, second: string, kind: Entry["kind"]): Promise<boolean> {
  if (kind === "folder") return true;
  if (kind === "link") return (await readlink(first)) === (await readlink(second));
  // Anything else, such as a socket, isn't in an app: never taken as the same.
  return kind === "file" && isSameFile(first, second);
}

async function isSameFile(first: string, second: string): Promise<boolean> {
  const [firstStat, secondStat] = await Promise.all([lstat(first), lstat(second)]);
  if (firstStat.size !== secondStat.size || whoCanRun(firstStat.mode) !== whoCanRun(secondStat.mode))
    return false;
  const firstFile = await open(first);
  try {
    const secondFile = await open(second);
    try {
      return await isSameBytes(firstFile, secondFile);
    } finally {
      await secondFile.close();
    }
  } finally {
    await firstFile.close();
  }
}

const whoCanRun = (mode: number) => mode & 0o111;

/** Whether both files read the same bytes to their ends, a chunk at a time. */
async function isSameBytes(first: FileHandle, second: FileHandle): Promise<boolean> {
  const firstChunk = Buffer.alloc(CHUNK_BYTES);
  const secondChunk = Buffer.alloc(CHUNK_BYTES);
  for (let position = 0; ; ) {
    const [{ bytesRead }, secondRead] = await Promise.all([
      first.read(firstChunk, 0, CHUNK_BYTES, position),
      second.read(secondChunk, 0, CHUNK_BYTES, position),
    ]);
    if (bytesRead !== secondRead.bytesRead) return false;
    if (bytesRead === 0) return true;
    if (!firstChunk.subarray(0, bytesRead).equals(secondChunk.subarray(0, bytesRead))) return false;
    position += bytesRead;
  }
}
