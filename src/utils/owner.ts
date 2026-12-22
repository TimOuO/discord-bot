import { config } from "../config";

/**
 * 是不是機器人擁有者。沒設定擁有者時一律不是——寧可沒人能用，也不要變成誰都能用。
 *
 * 不能只靠指令的 setDefaultMemberPermissions：伺服器管理員可以在「整合」設定裡把指令
 * 開放給任何人，而擁有者限定的東西（例如機器人的狀態）是所有伺服器共用的。
 */
export function isBotOwner(userId: string): boolean {
  return Boolean(config.ownerUserId) && userId === config.ownerUserId;
}
