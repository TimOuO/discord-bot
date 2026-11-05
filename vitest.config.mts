import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      // service 層測試打的是獨立的測試資料庫，不會碰到 prisma/dev.db，
      // 更不會碰到伺服器上真實玩家的資料
      DATABASE_URL: "file:./prisma/test.db",
    },
    globalSetup: "./test/globalSetup.ts",
    // 多個測試檔共用同一個 SQLite 檔案，關掉平行執行避免互相干擾
    fileParallelism: false,
    // 預設的 5 秒在部署 gate 上會誤判：VM 是 E2.1.Micro，只保證 1/8 OCPU，整套測試跑到後段
    // 被降速時，連打 30 場戰鬥的測試從本機的 0.9 秒拖到超過 5 秒，正確的版本被擋下來退版。
    // gate 要擋的是程式錯誤，不是機器慢；真的卡住的測試 20 秒一樣抓得到
    testTimeout: 20_000,
  },
});
