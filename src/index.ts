import { GatewayIntentBits } from "discord.js";
import { config } from "./config";
import { registerEvents } from "./events";
import { registerCommands } from "./commands";
import { ExtendedClient } from "./structures/ExtendedClient";
import { installCrashNotifier } from "./services/crashNotifier";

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
