import { Client, AttachmentBuilder } from "discord.js";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { gzipSync } from "zlib";
import { config } from "../config";
import { databaseUrl } from "./dbService";
import { getLocalDateString } from "../utils/datetime";

const DB_PATH = databaseUrl.replace(/^file:/, "");
const BACKUP_DIR = path.join(path.dirname(DB_PATH), "backups");
const RETENTION_DAYS = 7;
// Discord 的附件上限是 10MB，留一點空間
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

// 只刪過期的備份檔，不會動到當天剛產生的那份
function pruneOldBackups(backupDir: string): void {
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  for (const file of fs.readdirSync(backupDir)) {
    if (!file.startsWith("dev-") || !file.endsWith(".db")) continue;
    const filePath = path.join(backupDir, file);
    if (fs.statSync(filePath).mtimeMs < cutoff) {
      fs.unlinkSync(filePath);
    }
  }
}

/** 先寫到暫存檔、完整了才改名，所以正式檔名底下永遠不會是做到一半的備份 */
async function createBackupFile(dbPath: string, backupPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  const partialPath = `${backupPath}.partial`;

  try {
    // 用 better-sqlite3 內建的線上備份，不會鎖住正在運作的資料庫
    const sourceDb = new Database(dbPath, { readonly: true });
    try {
      await sourceDb.backup(partialPath);
    } finally {
      sourceDb.close();
    }
    fs.renameSync(partialPath, backupPath);
  } catch (error) {
    fs.rmSync(partialPath, { force: true });
    throw error;
  }
}

/** 太大就壓縮，壓完還是太大就只送文字警告——本機檔案都還在，不能因為送不出去就當作沒備份 */
function buildBackupMessage(today: string, backupPath: string, maxAttachmentBytes: number) {
  const content = `📦 資料庫每日備份（${today}）`;
  if (fs.statSync(backupPath).size <= maxAttachmentBytes) {
    return { content, files: [new AttachmentBuilder(backupPath)] };
  }

  const compressed = gzipSync(fs.readFileSync(backupPath));
  if (compressed.length <= maxAttachmentBytes) {
    const name = `${path.basename(backupPath)}.gz`;
    return { content, files: [new AttachmentBuilder(compressed, { name })] };
  }

  return {
    content: `⚠️ 今天（${today}）的資料庫備份做好了，但壓縮後還是超過附件上限、沒辦法私訊。檔案留在主機上：${backupPath}`,
  };
}

export interface BackupOptions {
  dbPath: string;
  backupDir: string;
  maxAttachmentBytes: number;
}

/**
 * 回傳「檢查一次、需要的話就備份」的函式。
 *
 * 「檔案做好了」跟「私訊送出了」分開記錄：私訊失敗只重試私訊，直接用已經做好的檔案；
 * 以前兩件事綁在一起，私訊一失敗就會把完全正常的備份檔刪掉。
 */
export function createBackupRunner(client: Client, options: BackupOptions): () => Promise<void> {
  let fileDate: string | null = null;
  let sentDate: string | null = null;
  let failureNotifiedDate: string | null = null; // 同一天只私訊一次失敗通知，避免每 15 分鐘炸一次 DM

  async function notifyFailure(ownerId: string, today: string, what: string, error: unknown) {
    if (failureNotifiedDate === today) return;
    failureNotifiedDate = today;
    try {
      const user = await client.users.fetch(ownerId);
      const message = error instanceof Error ? error.message : String(error);
      await user.send(
        `⚠️ 今天（${today}）的${what}，之後每 15 分鐘會自動重試，成功之前不會再通知。錯誤：${message}`
      );
    } catch (notifyError) {
      console.error("備份失敗通知也送不出去:", notifyError);
    }
  }

  return async () => {
    const ownerId = config.backupDmUserId;
    if (!ownerId) return;

    const today = getLocalDateString(new Date());
    if (sentDate === today) return;

    const backupPath = path.join(options.backupDir, `dev-${today}.db`);

    if (fileDate !== today || !fs.existsSync(backupPath)) {
      try {
        await createBackupFile(options.dbPath, backupPath);
        fileDate = today;
      } catch (error) {
        console.error("資料庫備份失敗:", error);
        await notifyFailure(ownerId, today, "資料庫備份失敗了", error);
        return;
      }

      try {
        pruneOldBackups(options.backupDir);
      } catch (error) {
        console.error("清除過期備份時發生錯誤:", error);
      }
    }

    try {
      const user = await client.users.fetch(ownerId);
      await user.send(buildBackupMessage(today, backupPath, options.maxAttachmentBytes));
      sentDate = today;
      console.log(`資料庫備份完成並已私訊送出: ${backupPath}`);
    } catch (error) {
      console.error(`備份私訊送不出去（本機檔案已保留 ${backupPath}）:`, error);
      await notifyFailure(ownerId, today, "備份檔做好了，但私訊送不出去", error);
    }
  };
}

// 開機立刻跑一次，之後每 15 分鐘檢查一次日期（台北時區）有沒有變，變了才真的備份一次
export function startDailyBackup(client: Client): void {
  const runBackup = createBackupRunner(client, {
    dbPath: DB_PATH,
    backupDir: BACKUP_DIR,
    maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
  });
  void runBackup();
  setInterval(() => void runBackup(), 15 * 60 * 1000);
}
