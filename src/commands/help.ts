import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
  ColorResolvable,
  MessageFlags,
  ApplicationCommandOptionType,
} from "discord.js";
import { ExtendedClient } from "../structures/ExtendedClient";
import { isBotOwner } from "../utils/owner";
import type { Command } from "./index";

interface CommandOptionJSON {
  type: ApplicationCommandOptionType;
  name: string;
  description: string;
  options?: CommandOptionJSON[];
}

interface CommandJSON {
  name: string;
  description: string;
  default_member_permissions?: string | null;
  options?: CommandOptionJSON[];
}

// 把指令定義（可能有子指令、子指令群組）攤平成一行一個可執行的完整指令
function describeCommand(json: CommandJSON): string[] {
  const options = json.options ?? [];
  const hasSubLevel = options.some(
    (option) =>
      option.type === ApplicationCommandOptionType.Subcommand ||
      option.type === ApplicationCommandOptionType.SubcommandGroup
  );

  if (!hasSubLevel) {
    return [`\`/${json.name}\` — ${json.description}`];
  }

  const lines: string[] = [];
  for (const option of options) {
    if (option.type === ApplicationCommandOptionType.Subcommand) {
      lines.push(`\`/${json.name} ${option.name}\` — ${option.description}`);
    } else if (option.type === ApplicationCommandOptionType.SubcommandGroup) {
      for (const sub of option.options ?? []) {
        lines.push(`\`/${json.name} ${option.name} ${sub.name}\` — ${sub.description}`);
      }
    }
  }
  return lines;
}

export default {
  data: new SlashCommandBuilder().setName("help").setDescription("查看所有可用指令"),

  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const client = interaction.client as ExtendedClient;
    const isOwner = isBotOwner(interaction.user.id);

    const commands = [...client.commands.values()]
      .filter((command) => command.data.name !== "help")
      .sort((a, b) => a.data.name.localeCompare(b.data.name));

    const embed = new EmbedBuilder().setTitle("📖 指令說明").setColor("#3498db" as ColorResolvable);

    for (const command of commands) {
      const json = command.data.toJSON() as CommandJSON;

      // 有設預設權限的指令（目前只有 /status）都是擁有者限定，對其他人隱藏
      if (json.default_member_permissions != null && !isOwner) continue;

      embed.addFields({
        name: `/${json.name}`,
        value: describeCommand(json).join("\n"),
      });
    }

    return interaction.editReply({ embeds: [embed] });
  },
} satisfies Command;
