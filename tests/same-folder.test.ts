import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSameFolder } from "../src/same-folder.js";
import { tempFolder } from "./helpers/fake-tools.js";

/** A folder holding an app's usual things: a file, a file in a folder, and a link. */
async function appLike(changes: { text?: string; extra?: boolean; linkTo?: string } = {}): Promise<string> {
  const folder = await tempFolder();
  await mkdir(path.join(folder, "Frameworks"));
  await writeFile(path.join(folder, "Info.plist"), "plist");
  await writeFile(path.join(folder, "Frameworks", "Kit"), changes.text ?? "code");
  await symlink(changes.linkTo ?? "Frameworks/Kit", path.join(folder, "Current"));
  if (changes.extra === true) await writeFile(path.join(folder, "Extra"), "");
  return folder;
}

describe("isSameFolder", () => {
  it("takes two folders with the same names, bytes and links as the same", async () => {
    expect(await isSameFolder(await appLike(), await appLike())).toBe(true);
  });

  it("tells apart a file changed to other bytes of the same length", async () => {
    expect(await isSameFolder(await appLike(), await appLike({ text: "edit" }))).toBe(false);
  });

  it("tells apart a folder with one more file, or a link to elsewhere", async () => {
    expect(await isSameFolder(await appLike(), await appLike({ extra: true }))).toBe(false);
    expect(await isSameFolder(await appLike(), await appLike({ linkTo: "Info.plist" }))).toBe(false);
  });

  it("tells apart the same bytes with other rights to run", async () => {
    const [first, second] = [await appLike(), await appLike()];
    await chmod(path.join(first, "Frameworks", "Kit"), 0o755);
    await chmod(path.join(second, "Frameworks", "Kit"), 0o655);
    expect(await isSameFolder(first, second)).toBe(false);
  });

  it("never takes a folder with a file it can't read as the same", async () => {
    const [first, second] = [await appLike(), await appLike()];
    await chmod(path.join(second, "Frameworks", "Kit"), 0o000);
    expect(await isSameFolder(first, second)).toBe(false);
  });

  it("never takes a missing folder as the same", async () => {
    const folder = await appLike();
    expect(await isSameFolder(folder, path.join(folder, "missing"))).toBe(false);
  });
});
