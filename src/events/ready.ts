import { ActivityType } from "discord.js";
import { ExtendedClient } from "../structures/ExtendedClient";
import { startDailyVoiceStatusRotation } from "../services/voiceStatusService";
import { startDailyBackup } from "../services/backupService";
import { startSteamFreeGameAlerts } from "../services/steamFreeService";

export default (client: ExtendedClient): void => {
  // once：裡面會啟動三組計時器，同一個行程再觸發一次就會各疊一組，公告跟備份都會重複
  client.once("clientReady", () => {
    if (!client.user) return;

    console.log(`已登入為 ${client.user.tag}`);

    client.user.setPresence({
      activities: [
        {
          name: "🐈🐈🐈‍⬛🐈‍⬛",
          type: ActivityType.Watching,
        },
      ],
      status: "online",
    });

    startDailyVoiceStatusRotation(client.rest);
    startDailyBackup(client);
    startSteamFreeGameAlerts(client);
  });
};
