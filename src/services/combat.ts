// 戰鬥/成長的「純規則」：不碰資料庫、不做任何 I/O，同樣的輸入永遠得到同樣分布的輸出。
// 從 rpgService 抽出來的目的有兩個：
// 1. scripts/simBalance.ts 要能直接 import 這些公式跑平衡模擬。留在 rpgService 的話，
//    光是 import 就會因為 dbService 在模組載入時 new PrismaClient 而需要 DATABASE_URL。
// 2. 調數值的時候，所有可調參數集中在同一個檔案裡，不用在近千行的 service 裡東翻西找。
import { randomInt, randomPercentChance } from "../utils/random";
import type { EffectiveStats } from "./itemService";

// ── 傷害公式 ────────────────────────────────────────────────
// 防禦 100 減傷 50%（200 減傷 66%，以此類推），只會「減傷」不會「完全免疫」；
// 舊公式是直接相減（傷害=攻擊-防禦），防禦一旦超過攻擊就會被保底傷害卡死在 1，
// 裝備越堆越強反而讓戰鬥完全沒難度，改百分比減傷後不管數值再怎麼成長都不會出現這個問題
export const DEFENSE_MITIGATION_CONSTANT = 100;

export function calculateDamage(attack: number, defense: number): number {
  const mitigated =
    (attack * DEFENSE_MITIGATION_CONSTANT) / (DEFENSE_MITIGATION_CONSTANT + defense);
  return Math.max(1, Math.round(mitigated) + randomInt(-2, 3));
}

// ── 敵人 ────────────────────────────────────────────────────
export interface EnemyEncounter {
  name: string;
  level: number;
  health: number;
  attack: number;
  defense: number;
}

export function rollEnemy(level: number, namePool: string[]): EnemyEncounter {
  return {
    name: namePool[randomInt(0, namePool.length)],
    level,
    health: 80 + level * 10,
    attack: 8 + level * 2,
    defense: 4 + level,
  };
}

// 一般戰鬥的敵人等級擲骰。基準是「玩家等級 -1」，再加上一個隨機偏移：
// Lv6+ 偏移是 {-1,0,1,2}（平均 +0.5，所以敵人平均落在玩家等級 -0.5），
// Lv5 以下偏移是 {-2,-1,0,1}，敵人不會超過玩家等級——新手保護，避免剛開始玩、
// 還沒有任何裝備時運氣不好抽到更強的敵人就直接落敗（百分比減傷公式沒有舊公式那麼寬容）
export function rollEnemyLevel(userLevel: number): number {
  const variance = userLevel <= 5 ? randomInt(-2, 2) : randomInt(-1, 3);
  return Math.max(1, userLevel - 1 + variance);
}

// ── 單場戰鬥 ────────────────────────────────────────────────
// /rpg battle、/rpg dungeon 的每一層、菁英怪都共用同一套回合模擬
export function simulateCombat(
  effectiveStats: EffectiveStats,
  enemy: EnemyEncounter,
  startHealth: number
): { result: "win" | "lose"; finalHealth: number; rounds: number } {
  let userHealth = startHealth;
  let currentEnemyHealth = enemy.health;
  let rounds = 0;

  while (userHealth > 0 && currentEnemyHealth > 0) {
    rounds++;
    let userDamage = calculateDamage(effectiveStats.attack, enemy.defense);
    // 爆擊：裝備 critRate 加成的機率讓這回合傷害翻倍
    if (randomPercentChance(effectiveStats.critRate)) {
      userDamage *= 2;
    }
    currentEnemyHealth -= userDamage;

    if (currentEnemyHealth > 0) {
      // 閃避：裝備 dodgeRate 加成的機率讓這回合完全不受傷
      const dodged = randomPercentChance(effectiveStats.dodgeRate);
      if (!dodged) {
        const enemyDamage = calculateDamage(enemy.attack, effectiveStats.defense);
        userHealth -= enemyDamage;
      }
    }
  }

  return { result: userHealth > 0 ? "win" : "lose", finalHealth: userHealth, rounds };
}

// ── 戰鬥後的血量規則 ────────────────────────────────────────
// 打贏一場戰鬥回血的比例：改成百分比而不是固定 +10，
// 換成百分比減傷公式後每場戰鬥動輒損血幾十到上百點，固定 +10 早就變得聊勝於無
export const WIN_HEAL_RATIO = 0.15;

export function healOnWin(currentHealth: number, maxHealth: number): number {
  return Math.min(currentHealth + Math.round(maxHealth * WIN_HEAL_RATIO), maxHealth);
}

// 落敗後血量的保底比例。新手通常還沒買藥水、也不知道要去商店買，而敵人每場都是滿血迎戰，
// 玩家只要沒有回到接近滿血，下一場就會持續處於劣勢，形成「血越少、越容易再輸、血更少」的死亡螺旋。
//
// 原本是 Lv5 以下 80%、Lv6 以上直接掉到 30% 的硬切，結果螺旋沒有消失、只是整個搬到 Lv6：
// npm run sim:balance 實測連續作戰勝率，Lv5 沒裝備 48%／新手套 61%，到 Lv6 直接崩到 3%／4%。
// 改成 Lv5 到 Lv15 線性遞減，讓保護隨著玩家有能力買裝備藥水而逐步收回（同樣實測，
// Lv6 回到 29%／46%，Lv15 以後維持原本的 30%）。
//
// 注意這裡只處理「場內連續作戰」的螺旋。「昨天輸了今天回來還是殘血」是另一個獨立的軸，
// 由下面的 offlineRegen() 處理。
const LOSS_FLOOR_MAX_RATIO = 0.8; // Lv5 以下
const LOSS_FLOOR_MIN_RATIO = 0.3; // Lv15 以上
const LOSS_FLOOR_RAMP_START_LEVEL = 5;
const LOSS_FLOOR_RAMP_END_LEVEL = 15;

export function lossHealthFloor(maxHealth: number, userLevel: number): number {
  let ratio: number;
  if (userLevel <= LOSS_FLOOR_RAMP_START_LEVEL) {
    ratio = LOSS_FLOOR_MAX_RATIO;
  } else if (userLevel >= LOSS_FLOOR_RAMP_END_LEVEL) {
    ratio = LOSS_FLOOR_MIN_RATIO;
  } else {
    const progress =
      (userLevel - LOSS_FLOOR_RAMP_START_LEVEL) /
      (LOSS_FLOOR_RAMP_END_LEVEL - LOSS_FLOOR_RAMP_START_LEVEL);
    ratio = LOSS_FLOOR_MAX_RATIO - progress * (LOSS_FLOOR_MAX_RATIO - LOSS_FLOOR_MIN_RATIO);
  }
  return Math.max(10, Math.floor(maxHealth * ratio));
}

// ── 離線回血 ────────────────────────────────────────────────
// 上面那條「場內螺旋」由 lossHealthFloor 擋住，但「昨天輸了、今天回來還是殘血」是另一條軸：
// 沒有隨時間恢復的話，玩家唯一的回血管道是簽到（+30%）跟打贏（+15%），而打贏本身就需要血。
//
// 速率錨點刻意綁在 LOSS_FLOOR_MIN_RATIO 上：從落敗保底回到滿血花 8 小時（睡一覺）。
// 選 8 小時而不是更快，是為了只解決「跨天」那條軸、不去動場內平衡——連續遊玩時每小時
// 只回 8.75%，該喝藥水還是得喝。
//
// 上線時（2026-09-06）四個玩家都在有效上限的 98~100%，也就是說這個問題當下並不存在，
// 這是預防性的。沒有可以驗證速率的訊號，之後要調的話唯一的依據是玩家反映。
export const OFFLINE_REGEN_TO_FULL_HOURS = 8;
export const OFFLINE_REGEN_PER_HOUR_RATIO =
  (1 - LOSS_FLOOR_MIN_RATIO) / OFFLINE_REGEN_TO_FULL_HOURS;

const MS_PER_HOUR = 60 * 60 * 1000;

/**
 * 離線 elapsedMs 之後應該回多少血。
 *
 * **回傳 0 有兩種意思，呼叫端要一起處理**：已經滿血，或是時間短到連 1 點都不到。
 * 後者是個陷阱——上限 120 的新手每小時只回 10.5 點，每兩分鐘下一個指令就是 0.35 點，
 * 如果呼叫端照樣把「上次回血時間」推到現在，他永遠不會回血。算出 0 就別動那個時間戳。
 */
export function offlineRegen(
  currentHealth: number,
  effectiveMaxHealth: number,
  elapsedMs: number
): number {
  if (currentHealth >= effectiveMaxHealth) return 0;
  if (elapsedMs <= 0) return 0;

  const hours = elapsedMs / MS_PER_HOUR;
  const gain = Math.floor(effectiveMaxHealth * OFFLINE_REGEN_PER_HOUR_RATIO * hours);
  return Math.min(gain, effectiveMaxHealth - currentHealth);
}

/** 從現在的血量回到滿血還要多少毫秒；已經滿血回 0 */
export function msUntilFullHealth(currentHealth: number, effectiveMaxHealth: number): number {
  if (currentHealth >= effectiveMaxHealth) return 0;
  const missing = effectiveMaxHealth - currentHealth;
  const perHour = effectiveMaxHealth * OFFLINE_REGEN_PER_HOUR_RATIO;
  return Math.ceil((missing / perHour) * MS_PER_HOUR);
}

// ── 等級成長 ────────────────────────────────────────────────
// 升到某等級需要的「累計」總經驗值，平方成長：等級越高，落差越大
// 舊公式是純線性（level*100），導致等級越高完全沒有變難，18 級只要 1800 經驗
export function xpThresholdForLevel(level: number): number {
  return 50 * level * level;
}

// 每升一級加多少屬性
export const LEVEL_UP_ATTACK_GAIN = 2;
export const LEVEL_UP_DEFENSE_GAIN = 1;
export const LEVEL_UP_MAX_HEALTH_GAIN = 10;

// 結構上跟 Prisma 的 UserUpdateInput 相容（可以直接展開進 data），但這裡刻意不 import
// Prisma 的型別，讓這個模組完全不知道持久層的存在
export interface LevelUpStatIncrements {
  level?: { increment: number };
  attack?: { increment: number };
  defense?: { increment: number };
  maxHealth?: { increment: number };
}

export interface LevelUpResult {
  newLevel: number;
  levelsGained: number;
  /** 升級後的有效生命上限；沒升級時就等於傳進來的 currentMaxHealth */
  newMaxHealth: number;
  /** 直接展開進 prisma.user.update 的 data 裡用；沒升級時是空物件 */
  statIncrements: LevelUpStatIncrements;
}

// 所有會給經驗的地方（戰鬥勝敗、菁英怪、地下城、釣魚、採集、簽到）都要跑同一套升級判定，
// 只加經驗不判定的話，經驗會超過門檻卻不升級。
// 這裡只算「共通的部分」——跨了幾級、新的生命上限、要寫進資料庫的屬性增量；
// 血量最後要寫多少刻意不在這裡決定，因為各處的規則本來就不一樣（勝利補滿、落敗砍到下限、
// 地下城與釣魚採集完全不動血量），硬要一起抽只會變成一堆旗標參數
export function computeLevelUp(
  currentLevel: number,
  newXP: number,
  currentMaxHealth: number
): LevelUpResult {
  // 用迴圈處理一次獲得的經驗值就跨過多個等級門檻的情況
  let newLevel = currentLevel;
  while (newXP >= xpThresholdForLevel(newLevel)) {
    newLevel++;
  }
  const levelsGained = newLevel - currentLevel;

  return {
    newLevel,
    levelsGained,
    newMaxHealth: currentMaxHealth + levelsGained * LEVEL_UP_MAX_HEALTH_GAIN,
    statIncrements:
      levelsGained > 0
        ? {
            level: { increment: levelsGained },
            attack: { increment: levelsGained * LEVEL_UP_ATTACK_GAIN },
            defense: { increment: levelsGained * LEVEL_UP_DEFENSE_GAIN },
            maxHealth: { increment: levelsGained * LEVEL_UP_MAX_HEALTH_GAIN },
          }
        : {},
  };
}
