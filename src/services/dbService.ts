import dotenv from "dotenv";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../generated/prisma";

// 這個模組現在自己讀 process.env.DATABASE_URL（原本是交給 Prisma 內部處理），
// 所以不能依賴呼叫端事先載入 .env，這裡直接載入一次以確保萬用
dotenv.config({ quiet: true });

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("缺少 DATABASE_URL，請在 .env 設定，例如 file:./prisma/dev.db");
  }
  return url;
}

// 備份也用這個值，兩邊各讀各的話設定一有出入就會備份到另一個檔案。
// 刻意不放在 config.ts：那邊載入時會檢查 BOT_TOKEN，種子腳本不該被迫設定 Token
export const databaseUrl = requireDatabaseUrl();

// 宣告全域變數以在熱重載時避免多個實例
declare global {
  // eslint-disable-next-line no-var
  var prisma: PrismaClient | undefined;
}

// Prisma 7 起不再從 schema.prisma 讀取 datasource url，改由 driver adapter 傳入
const adapter = new PrismaBetterSqlite3({ url: databaseUrl });

// 建立單一實例。
// 注意：$transaction 的 callback 裡只能 await tx 的查詢，不能用這個全域 prisma、
// 也不能等 Discord API、計時器或網路請求，不然別人的寫入會掉進那個交易裡（見 docs/adr/0006）
export const prisma = global.prisma || new PrismaClient({ adapter });

// 在非生產環境中，將 prisma 設為全域變數以避免熱重載時產生過多連接
if (process.env.NODE_ENV !== "production") global.prisma = prisma;

export default prisma;
