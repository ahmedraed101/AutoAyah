import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFsCache } from "./fs-cache.js";

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aa-cache-test-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("createFsCache", () => {
  it("finds its files after the data folder moves, and leaves the old folder alone", async () => {
    const before = tempDir();
    const after = tempDir();
    await createFsCache(before).writeFile("bg:a", "background", "unsplash", Buffer.from("picture"), true);
    cpSync(before, after, { recursive: true });

    const moved = createFsCache(after);
    const entry = await moved.get("bg:a");
    expect(entry?.path.startsWith(after)).toBe(true);
    expect((await moved.readFile("bg:a"))?.toString()).toBe("picture");

    await moved.remove("bg:a");
    expect(existsSync(entry!.path)).toBe(false);
    expect((await createFsCache(before).readFile("bg:a"))?.toString()).toBe("picture");
  });

  it("treats an entry whose file is gone as missing, so it is downloaded again", async () => {
    const cache = createFsCache(tempDir());
    const entry = await cache.writeFile("bg:a", "background", "unsplash", Buffer.from("picture"));
    rmSync(entry.path);
    expect(await cache.get("bg:a")).toBeNull();
    expect(await cache.list()).toHaveLength(0);
    await cache.writeFile("bg:a", "background", "unsplash", Buffer.from("again"));
    expect((await cache.get("bg:a"))?.key).toBe("bg:a");
  });
});
