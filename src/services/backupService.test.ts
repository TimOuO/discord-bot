import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Client } from "discord.js";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";

vi.mock("../config", () => ({ config: { backupDmUserId: "owner" } }));

import { createBackupRunner } from "./backupService";

let dir: string;
let dbPath: string;
let backupDir: string;

// 一律用暫存目錄，不能碰到 prisma/backups 裡真的備份
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-bot-backup-"));
  dbPath = path.join(dir, "source.db");
  backupDir = path.join(dir, "backups");
  const db = new Database(dbPath);
  db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('hello')");
  db.close();
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function setup(maxAttachmentBytes = 8 * 1024 * 1024) {
  const send = vi.fn().mockResolvedValue(undefined);
  const client = { users: { fetch: async () => ({ send }) } } as unknown as Client;
  return { send, run: createBackupRunner(client, { dbPath, backupDir, maxAttachmentBytes }) };
}

describe("每日備份", () => {
  it("備份並私訊一次，同一天不會再送", async () => {
    const { send, run } = setup();

    await run();
    await run();

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].files).toHaveLength(1);
  });

  it("私訊失敗時保留備份檔，下一輪只重送、不重做", async () => {
    const { send, run } = setup();
    send.mockRejectedValue(new Error("Cannot send messages to this user"));

    await run();

    const files = fs.readdirSync(backupDir);
    expect(files).toHaveLength(1);
    const backupPath = path.join(backupDir, files[0]);
    const copy = new Database(backupPath, { readonly: true });
    expect(copy.prepare("SELECT v FROM t").get()).toEqual({ v: "hello" });
    copy.close();
    const madeAt = fs.statSync(backupPath).mtimeMs;

    send.mockReset().mockResolvedValue(undefined);
    await run();

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].files).toHaveLength(1);
    expect(fs.statSync(backupPath).mtimeMs).toBe(madeAt);
  });

  it("備份本身失敗時不留下不完整的檔案，而且會通知", async () => {
    const { send, run } = setup();
    fs.writeFileSync(dbPath, "這不是資料庫".repeat(500));

    await run();

    expect(fs.readdirSync(backupDir)).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toContain("資料庫備份失敗");
  });

  it("檔案太大先壓縮；壓完還是太大就只送文字，本機檔案照樣保留", async () => {
    const compressed = setup(4096);
    await compressed.run();
    expect(compressed.send.mock.calls[0][0].files[0].name).toMatch(/\.db\.gz$/);

    const tooBig = setup(1);
    await tooBig.run();
    expect(tooBig.send.mock.calls[0][0].files).toBeUndefined();
    expect(fs.readdirSync(backupDir)).toHaveLength(1);
  });
});
