import dotenv from "dotenv";
dotenv.config({ quiet: true });

if (!process.env.BOT_TOKEN) {
  throw new Error("缺少Discord機器人Token");
}

// 逗號分隔可以放多個伺服器 ID，例如 GUILD_ID=111,222
// 有設定就用伺服器專屬指令部署（近乎即時生效），沒設定就退回全域部署（最多可能要等 1 小時才會生效）
const guildIds = (process.env.GUILD_ID ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

export const config = {
  token: process.env.BOT_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildIds,
  prefix: "!",
  // messageCreate.ts 的關鍵字彩蛋只對這位使用者觸發；沒設定就整個功能不生效
  messageTriggerUserId: process.env.MESSAGE_TRIGGER_USER_ID,
  // 關鍵字彩蛋只在這個伺服器生效，不會被同一位使用者帶到其他伺服器（或 DM）觸發；沒設定就整個功能不生效
  messageTriggerGuildId: process.env.MESSAGE_TRIGGER_GUILD_ID,
  // 機器人擁有者，/status 只有這個人能用。沒設定就沿用備份的收件人，
  // 這樣伺服器上的 .env 不用跟著改；兩個都沒設定就沒有人能用
  ownerUserId: process.env.OWNER_USER_ID || process.env.BACKUP_DM_USER_ID,
  // 每日資料庫備份要私訊給誰；沒設定就不會備份
  backupDmUserId: process.env.BACKUP_DM_USER_ID,
  // 有人跳進語音頻道、自動簽到成功時，公告要發到哪個頻道。
  // 格式：伺服器ID:頻道ID，逗號分隔多組（不同伺服器的頻道 ID 不能共用，所以要各自對應）
  // 例如 DAILY_ANNOUNCE_CHANNEL_ID=111:333,222:444
  dailyAnnounceChannelsByGuild: new Map(
    (process.env.DAILY_ANNOUNCE_CHANNEL_ID ?? "")
      .split(",")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => pair.split(":").map((s) => s.trim()) as [string, string])
  ),
  // 每天自動輪替語音頻道狀態文字用的頻道清單。
  // 格式：頻道ID:詞庫名稱，逗號分隔多組；詞庫實際內容在 voiceStatusService.ts 裡設定
  // 例如 VOICE_STATUS_CHANNELS=111:cat,222:pigsLots
  voiceStatusChannels: new Map(
    (process.env.VOICE_STATUS_CHANNELS ?? "")
      .split(",")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => pair.split(":").map((s) => s.trim()) as [string, string])
  ),
  // Steam 限時免費遊戲要公告到哪些頻道，逗號分隔多個頻道 ID。
  // 沒設定就跟著 DAILY_ANNOUNCE_CHANNEL_ID，發到每個伺服器的簽到公告頻道
  steamFreeChannelIds: (process.env.STEAM_FREE_CHANNEL_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
};
