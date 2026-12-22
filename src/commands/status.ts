import {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ActivityType,
  InteractionContextType,
  MessageFlags,
} from "discord.js";
import type { ChatInputCommandInteraction, PresenceStatusData } from "discord.js";
import { isBotOwner } from "../utils/owner";
import type { Command } from "./index";

export default {
  data: new SlashCommandBuilder()
    .setName("status")
    .setDescription("更改機器人的狀態")
    .addStringOption((option) =>
      option
        .setName("type")
        .setDescription("狀態類型")
        .setRequired(true)
        .addChoices(
          { name: "遊玩中", value: "PLAYING" },
          { name: "直播中", value: "STREAMING" },
          { name: "聆聽中", value: "LISTENING" },
          { name: "觀看中", value: "WATCHING" },
          { name: "競爭中", value: "COMPETING" }
        )
    )
    .addStringOption((option) =>
      option
        .setName("content")
        .setDescription("狀態內容")
        .setRequired(true)
        // Discord 活動名稱的長度上限
        .setMaxLength(128)
    )
    .addStringOption((option) =>
      option
        .setName("status")
        .setDescription("上線狀態")
        .setRequired(false)
        .addChoices(
          { name: "在線", value: "online" },
          { name: "閒置", value: "idle" },
          { name: "請勿打擾", value: "dnd" },
          { name: "隱形", value: "invisible" }
        )
    )
    // 這兩個只是讓不相關的人看不到指令；真正的身分檢查在 execute 裡
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!isBotOwner(interaction.user.id)) {
      await interaction.reply({
        content: "這個指令只有機器人擁有者可以使用。",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const type = interaction.options.getString("type", true);
    const content = interaction.options.getString("content", true);
    const status = (interaction.options.getString("status") || "online") as PresenceStatusData;

    let activityType: ActivityType;

    switch (type) {
      case "PLAYING":
        activityType = ActivityType.Playing;
        break;
      case "STREAMING":
        activityType = ActivityType.Streaming;
        break;
      case "LISTENING":
        activityType = ActivityType.Listening;
        break;
      case "WATCHING":
        activityType = ActivityType.Watching;
        break;
      case "COMPETING":
        activityType = ActivityType.Competing;
        break;
      default:
        activityType = ActivityType.Playing;
    }

    try {
      interaction.client.user.setPresence({
        activities: [
          {
            name: content,
            type: activityType,
          },
        ],
        status: status,
      });

      await interaction.reply({
        content: `狀態已更新為：${type} ${content}，上線狀態：${status}`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      console.error("更新狀態時發生錯誤:", error);

      if (!interaction.replied && !interaction.deferred) {
        await interaction
          .reply({
            content: "更新狀態時發生錯誤！",
            flags: MessageFlags.Ephemeral,
          })
          .catch(console.error);
      }
    }
  },
} satisfies Command;
