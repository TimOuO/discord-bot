import {
  SharedSlashCommand,
  ChatInputCommandInteraction,
  AutocompleteInteraction,
} from "discord.js";
import fs from "fs";
import path from "path";
import { ExtendedClient } from "../structures/ExtendedClient";

export interface Command {
  // 原本寫成 `SlashCommandBuilder | any`，但只要 union 裡有 any，整個型別就塌成 any，
  // 前面那個 SlashCommandBuilder 完全沒有作用。會加 any 是因為指令一旦串了 .addStringOption()
  // 或 .addSubcommand()，回傳的型別就不再是 SlashCommandBuilder，而是
  // SlashCommandOptionsOnlyBuilder / SlashCommandSubcommandsOnlyBuilder。
  // SharedSlashCommand 是這三者共同的介面（帶 name 跟 toJSON()），剛好就是這裡真正需要的契約
  data: SharedSlashCommand;
  // 這裡原本寫 CommandInteraction，但那個型別涵蓋右鍵選單指令（沒有 .options），
  // 跟所有實作實際需要的 ChatInputCommandInteraction 不相容——之所以一直沒爆，
  // 是因為載入時用 `as Command` 硬轉，等於從來沒有真的檢查過
  execute: (interaction: ChatInputCommandInteraction) => Promise<unknown>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<unknown>;
}

export function isLoadableModule(file: string): boolean {
  if (file.endsWith(".d.ts") || file.endsWith(".map")) return false;
  // 編譯出來的 dist 沒有測試檔，但 npm run deploy 跟 npm run dev 是直接跑 src，
  // 載到測試檔會整個失敗、一個指令都註冊不了
  if (/\.test\.[jt]s$/.test(file)) return false;
  const ext = path.extname(file);
  if (ext !== ".ts" && ext !== ".js") return false;
  return path.basename(file, ext) !== "index";
}

// 供這個檔案與 deploy-commands.ts 共用：掃描 commands 目錄、載入每個指令模組。
// 指令可以是單一檔案（foo.ts），也可以是資料夾（foo/index.ts，太大的指令拆多個檔案時用）；
// require() 目錄時 Node 本來就會自動找裡面的 index，不用額外處理
export function loadCommandModules(): { file: string; command: Command }[] {
  const commandsPath = path.join(__dirname);
  const entries = fs.readdirSync(commandsPath, { withFileTypes: true });

  const results: { file: string; command: Command }[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const command = require(path.join(commandsPath, entry.name)).default as Command;
      results.push({ file: `${entry.name}/index`, command });
      continue;
    }
    if (!isLoadableModule(entry.name)) continue;
    const command = require(path.join(commandsPath, entry.name)).default as Command;
    results.push({ file: entry.name, command });
  }
  return results;
}

// 開機時只把指令載入 client.commands 供本地執行對照，不會呼叫 Discord REST API
// 註冊/更新斜線指令請執行 `npm run deploy`（src/deploy-commands.ts）
export function registerCommands(client: ExtendedClient): void {
  for (const { file, command } of loadCommandModules()) {
    if (command && "data" in command && "execute" in command) {
      client.commands.set(command.data.name, command);
    } else {
      console.log(`警告: ${file} 缺少必要的 'data' 或 'execute' 屬性`);
    }
  }

  console.log("已載入的指令:", [...client.commands.keys()].join(", "));
}
