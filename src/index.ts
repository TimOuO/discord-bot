import { GatewayIntentBits } from "discord.js";
import { config } from "./config";
import { registerEvents } from "./events";
import { registerCommands } from "./commands";
import { ExtendedClient } from "./structures/ExtendedClient";
import { installCrashNotifier } from "./services/crashNotifier";
import prisma from "./services/dbService";

/**
 * 優雅關閉。每次部署都會 `pm2 restart`，沒有 handler 的話行程會在收到訊號的當下直接結束，
 * 多步驟的資料庫寫入可能只做了一半（例如連戰場次加了、結算卻沒寫）。
 *
 * 有了 handler，Node 會等到事件迴圈的下一輪才執行它，而 service 的資料庫操作不會讓出
 * 事件迴圈（見 docs/adr/0006），所以已經開始的那一串寫入一定會先做完。
 */
function installShutdownHandlers(client: ExtendedClient): void {
  let shuttingDown = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`收到 ${signal}，正在關閉機器人`);

    try {
      await client.destroy();
      await prisma.$disconnect();
    } catch (error) {
      console.error("關閉機器人時發生錯誤:", error);
    }
    process.exit(0);
  };

  process.on("SIGINT", (signal) => void shutdown(signal));
  process.on("SIGTERM", (signal) => void shutdown(signal));
}

async function main() {
  // 創建擴展的 Discord 客戶端
  const client = new ExtendedClient({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
    ],
    // 擋掉 @everyone、@here 與身分組提及，任何訊息都不會因為回顯了玩家輸入而通知全部的人。
    // 使用者提及要保留：關鍵字彩蛋跟 /random 是刻意提及使用者的
    allowedMentions: { parse: ["users"] },
  });
  installCrashNotifier(client);
  installShutdownHandlers(client);

  try {
    registerEvents(client);
    registerCommands(client);

    await client.login(config.token);
  } catch (error) {
    console.error("啟動機器人時發生錯誤:", error);
    process.exit(1);
  }
}

main();
