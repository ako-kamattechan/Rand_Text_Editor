import * as path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { DailyLockService } from "../src/core/dailyLock";
import { deriveCommitKey, verifyDailyCommit } from "../src/core/crypto";
import { ProfileRepository } from "../src/core/profileRepository";
import { parseTree } from "../src/shared/treeParser";
import { AutosaveScheduler } from "../src/shared/autosaveScheduler";
import { AppController } from "../src/core/appController";
import { makeTempDir, removeTempDir } from "./testUtils";

const dirs: string[] = [];

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) {
      await removeTempDir(dir);
    }
  }
});

describe("Acceptance", () => {
  it("1) round-trip encryption restores exact text", async () => {
    const dir = await makeTempDir("daily-lock-roundtrip-");
    dirs.push(dir);

    const masterKey = Buffer.alloc(32, 7);
    const repo = await ProfileRepository.open(dir, "p0", masterKey);
    const initial = repo.getFirstDocument();
    expect(initial).not.toBeNull();

    const content = "> Topic\n  line one\n  line two\nend";
    const treeJson = JSON.stringify(parseTree(content));
    repo.upsertDocument({
      id: initial!.id,
      title: "Test",
      bodyText: content,
      bodyTreeCacheJson: treeJson
    });
    await repo.flush();

    const rawEncrypted = await readFile(path.join(dir, "profiles", "p0.db.enc"), "utf8");
    expect(rawEncrypted.includes(content)).toBe(false);

    const reopened = await ProfileRepository.open(dir, "p0", masterKey);
    const loaded = reopened.getDocument(initial!.id);
    expect(loaded?.bodyText).toBe(content);
  });

  it("2) lock enforcement blocks inactive profile access and avoids inactive read", async () => {
    const dir = await makeTempDir("daily-lock-enforce-");
    dirs.push(dir);

    const masterKey = Buffer.alloc(32, 1);
    const controller = new AppController(
      dir,
      {
        getOrCreateMasterKey: async () => masterKey
      } as never,
      {
        resolve: async () => ({ day: "2026-02-18", profileId: "p0" as const, regenerated: false })
      } as never
    );

    await controller.initialize(new Date("2026-02-18T12:00:00-06:00"));
    expect(() => controller.assertActiveProfile("p1")).toThrowError(/Inactive profile/);

    const p0Path = path.join(dir, "profiles", "p0.db.enc");
    const p1Path = path.join(dir, "profiles", "p1.db.enc");
    const p0Exists = await readFile(p0Path, "utf8");
    expect(p0Exists.length).toBeGreaterThan(0);

    let p1Missing = false;
    try {
      await readFile(p1Path, "utf8");
    } catch {
      p1Missing = true;
    }
    expect(p1Missing).toBe(true);
  });

  it("3) commit integrity detects tampering and regenerates", async () => {
    const dir = await makeTempDir("daily-lock-commit-");
    dirs.push(dir);

    const service = new DailyLockService(dir);
    const masterKey = Buffer.alloc(32, 9);
    const now = new Date("2026-02-18T09:30:00-06:00");

    await service.resolve(masterKey, now);

    const metaPath = path.join(dir, "meta.json");
    const raw = await readFile(metaPath, "utf8");
    const parsed = JSON.parse(raw) as {
      day: string;
      choice: 0 | 1;
      salt: string;
      commit: string;
    };

    const tampered = { ...parsed, choice: parsed.choice === 0 ? 1 : 0 };
    await writeFile(metaPath, JSON.stringify(tampered, null, 2), "utf8");

    const result = await service.resolve(masterKey, now);
    expect(result.regenerated).toBe(true);

    const repaired = JSON.parse(await readFile(metaPath, "utf8")) as {
      day: string;
      choice: 0 | 1;
      salt: string;
      commit: string;
      warning?: string;
    };

    const commitKey = deriveCommitKey(masterKey);
    expect(verifyDailyCommit(commitKey, repaired)).toBe(true);
    expect(repaired.warning).toMatch(/Invalid commit/);
  });

  it("4) midnight selection is stable within day and fixed once/day", async () => {
    const dir = await makeTempDir("daily-lock-day-");
    dirs.push(dir);

    const service = new DailyLockService(dir);
    const masterKey = Buffer.alloc(32, 12);

    const first = await service.resolve(masterKey, new Date("2026-02-18T08:00:00-06:00"));
    const second = await service.resolve(masterKey, new Date("2026-02-18T22:15:00-06:00"));

    expect(second.day).toBe("2026-02-18");
    expect(second.profileId).toBe(first.profileId);

    const third = await service.resolve(masterKey, new Date("2026-02-19T08:00:00-06:00"));
    const fourth = await service.resolve(masterKey, new Date("2026-02-19T12:00:00-06:00"));

    expect(third.day).toBe("2026-02-19");
    expect(fourth.profileId).toBe(third.profileId);
  });

  it("5) tree parser emits deterministic nodes and bucket collapsing", () => {
    const text = [
      "> Root",
      "  detail",
      "  > Child",
      "    alpha",
      "    beta",
      "misc",
      "    orphan",
      "> Next",
      "  * bullet"
    ].join("\n");

    const tree = parseTree(text);

    expect(tree.nodes.map((node) => node.title)).toEqual(["Root", "Next"]);
    expect(tree.nodes[0]?.bucket).toEqual([{ lineStart: 1, lineEnd: 1 }]);
    expect(tree.nodes[0]?.children[0]?.title).toBe("Child");
    expect(tree.nodes[0]?.children[0]?.bucket).toEqual([{ lineStart: 3, lineEnd: 4 }]);
    expect(tree.nodes[1]?.bucket).toEqual([{ lineStart: 8, lineEnd: 8 }]);
    expect(tree.misc).toEqual([{ lineStart: 5, lineEnd: 6 }]);
  });

  it("6) autosave scheduler flushes by max interval (<=2s loss window)", async () => {
    let flushCount = 0;
    const scheduler = new AutosaveScheduler({
      debounceMs: 450,
      maxMs: 2000,
      flush: () => {
        flushCount += 1;
      }
    });

    for (let i = 0; i < 6; i += 1) {
      scheduler.markDirty();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(flushCount).toBeGreaterThanOrEqual(1);

    scheduler.markDirty();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(flushCount).toBeGreaterThanOrEqual(2);

    scheduler.dispose();
  });
});
