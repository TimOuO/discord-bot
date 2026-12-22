import {
  ChatInputCommandInteraction,
  ButtonInteraction,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  EmbedBuilder,
  ColorResolvable,
  MessageFlags,
} from "discord.js";
import { RPGService, GATHER_COOLDOWN_MS } from "../../services/rpgService";
import { PlayerNotice, describeCommandError } from "../../utils/errors";
import { formatCooldown } from "../../utils/datetime";
import { ItemService, RARITY_LABELS } from "../../services/itemService";
import { buildCustomId, parseCustomId, requireInteractionOwner } from "../../utils/interactions";
import { chip } from "../../utils/embeds";

function buildGatherRetryButton(ownerId: string): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(buildCustomId("gather_retry", ownerId))
    .setLabel(`再採一次（冷卻 ${formatCooldown(GATHER_COOLDOWN_MS)}）`)
    .setEmoji("⛏️")
    .setStyle(ButtonStyle.Primary);
}

// 「再採一次」放最前面、按鈕上直接標賣出金額，不用點下去才知道賣了多少錢（跟 fish/inventory 的全部賣掉按鈕同樣的道理）
function buildGatherActionRow(
  ownerId: string,
  itemName: string,
  unitPrice: number,
  quantity: number
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    buildGatherRetryButton(ownerId),
    new ButtonBuilder()
      .setCustomId(buildCustomId("gather_sell", ownerId, itemName))
      .setLabel(`立即賣掉（${unitPrice} 金幣）`)
      .setEmoji("💰")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(buildCustomId("gather_sell_all", ownerId, itemName))
      .setLabel(`全部賣掉（${quantity} 個・${unitPrice * quantity} 金幣）`)
      .setEmoji("💰")
      .setStyle(ButtonStyle.Secondary)
  );
}

// /rpg gather 首次執行、跟「再採一次」按鈕都呼叫這個，確保卡片長得一模一樣；
// not_started/cooldown 用丟錯誤的方式處理，讓呼叫端統一用 try/catch 決定要怎麼回覆
async function runGatherAndBuildReply(userId: string, username: string, avatarURL: string) {
  const result = await RPGService.gather(userId);

  if (result.status === "not_started") {
    throw new PlayerNotice("你尚未開始 RPG 冒險。請先使用 `/rpg start` 命令開始遊戲！");
  }
  if (result.status === "cooldown") {
    throw new PlayerNotice(
      `⛏️ 還在恢復體力，還要等 ${formatCooldown(result.remainingSeconds * 1000)}。`
    );
  }
  if (result.status === "empty") {
    const embed = new EmbedBuilder()
      .setAuthor({ name: username, iconURL: avatarURL })
      .setTitle("⛏️ 空手而歸")
      .setColor("#95a5a6" as ColorResolvable)
      .setDescription(result.message);
    return {
      embeds: [embed],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(buildGatherRetryButton(userId)),
      ],
    };
  }

  // 荒野獵者一次會收穫兩份（各自獨立抽的，可能是不同東西），所以這裡一律當成清單處理
  const lines = result.items.map((entry) => {
    const rarityLabel = RARITY_LABELS[entry.item.rarity] ?? entry.item.rarity;
    return `▷ 採到了一份 \`${entry.item.name}\`（${rarityLabel}）　目前 ${chip(entry.quantity)} 個`;
  });

  const embed = new EmbedBuilder()
    .setAuthor({ name: username, iconURL: avatarURL })
    .setTitle(result.items.length > 1 ? "⛏️ 採集成功！（雙倍收穫）" : "⛏️ 採集成功！")
    .setColor("#3498db" as ColorResolvable)
    .setDescription(
      [
        ...lines,
        `▷ 獲得經驗 ${chip(result.xpGained)} ✨`,
        ...(result.levelsGained > 0 ? [`🎉 升級到了 ${chip(result.newLevel)} 級！`] : []),
      ].join("\n")
    );

  // 賣出按鈕只針對第一份收穫；兩份不同東西時另一份留給玩家自己去背包處理，
  // 硬要在卡片上塞兩組賣出按鈕會讓「全部賣掉」指到哪一個變得不清楚
  const primary = result.items[0];
  const unitPrice = ItemService.getSellPricePerUnit(primary.item);
  return {
    embeds: [embed],
    components: [buildGatherActionRow(userId, primary.item.name, unitPrice, primary.quantity)],
  };
}

export async function handleGatherCommand(interaction: ChatInputCommandInteraction) {
  try {
    await interaction.deferReply();
    const payload = await runGatherAndBuildReply(
      interaction.user.id,
      interaction.user.username,
      interaction.user.displayAvatarURL()
    );
    return interaction.editReply(payload);
  } catch (error) {
    const message = describeCommandError("RPG Gather 命令錯誤", error);
    return interaction.editReply(`採集失敗：${message}`);
  }
}

// interactionCreate.ts 會把 "gather_retry:*" 的按鈕點擊導到這裡
// 發新訊息、不動原本那張卡片：跟 battle 的「再戰一次」同樣的道理，編輯原地不會把卡片頂到頻道最下面
export async function handleGatherRetryButton(interaction: ButtonInteraction) {
  const { ownerId } = parseCustomId(interaction.customId);
  if (!(await requireInteractionOwner(interaction, ownerId))) return;

  await interaction.deferReply();
  try {
    const payload = await runGatherAndBuildReply(
      interaction.user.id,
      interaction.user.username,
      interaction.user.displayAvatarURL()
    );
    await interaction.editReply(payload);
  } catch (error) {
    await interaction.deleteReply().catch(() => undefined);
    const message = describeCommandError("採集按鈕錯誤", error);
    await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral });
  }
}

// gather_sell、gather_sell_all 兩顆按鈕共用：賣完後把卡片改成灰色、附加「已賣出」欄位；
// 「再採一次」按鈕保留下來（不隨賣出動作清空），可以連續採集不用重打指令；失敗不動原本卡片
async function handleGatherSellInteraction(
  interaction: ButtonInteraction,
  sell: (
    userInternalId: string,
    itemName: string
  ) => Promise<{ sellPrice: number; amount?: number; goldAfter: number }>
) {
  const { ownerId, args } = parseCustomId(interaction.customId);
  if (!(await requireInteractionOwner(interaction, ownerId))) return;

  const itemName = args[0];

  await interaction.deferUpdate();
  try {
    const user = await RPGService.findUserByDiscordId(interaction.user.id);
    if (!user) throw new PlayerNotice("找不到你的角色資料");

    const { sellPrice, amount, goldAfter } = await sell(user.id, itemName);
    const soldLabel =
      (amount && amount > 1 ? `x${amount}，+${sellPrice} 金幣` : `+${sellPrice} 金幣`) +
      `（目前 ${goldAfter} 金幣）`;

    const originalEmbed = interaction.message.embeds[0];
    const embed = originalEmbed
      ? EmbedBuilder.from(originalEmbed)
          .setColor("#95a5a6" as ColorResolvable)
          .addFields({ name: "已賣出", value: `💰 ${soldLabel}` })
      : new EmbedBuilder().setDescription(`已賣出 ${soldLabel}`);

    const retryRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      buildGatherRetryButton(ownerId)
    );
    await interaction.editReply({ embeds: [embed], components: [retryRow] });
  } catch (error) {
    // 賣不掉（例如已經賣完了）不動原本卡片，只用 ephemeral 提示
    const message = describeCommandError("採集按鈕錯誤", error);
    await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral });
  }
}

// interactionCreate.ts 會把 "gather_sell:*" 的按鈕點擊導到這裡；只賣掉剛採到的這一份，不是全部
export async function handleGatherSellButton(interaction: ButtonInteraction) {
  await handleGatherSellInteraction(interaction, (userId, itemName) =>
    ItemService.sellItem(userId, itemName)
  );
}

// interactionCreate.ts 會把 "gather_sell_all:*" 的按鈕點擊導到這裡；賣掉背包裡這個材料的全部庫存
export async function handleGatherSellAllButton(interaction: ButtonInteraction) {
  await handleGatherSellInteraction(interaction, (userId, itemName) =>
    ItemService.sellAllOfItem(userId, itemName)
  );
}
