import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadEnv } from "./env.js";

const dirs: string[] = [];
function tempDataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "aa-env-test-"));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("loadEnv fileSecret", () => {
  it("is undefined and creates no .secret file when none exists", () => {
    const dataDir = tempDataDir();
    const env = loadEnv({ DATA_DIR: dataDir, APP_SECRET: "x" });
    expect(env.fileSecret).toBeUndefined();
    expect(existsSync(path.join(dataDir, ".secret"))).toBe(false);
  });

  it("reads an existing .secret without replacing APP_SECRET", () => {
    const dataDir = tempDataDir();
    writeFileSync(path.join(dataDir, ".secret"), "file-secret\n");
    const env = loadEnv({ DATA_DIR: dataDir, APP_SECRET: "x" });
    expect(env.fileSecret).toBe("file-secret");
    expect(env.APP_SECRET).toBe("x");
  });
});
