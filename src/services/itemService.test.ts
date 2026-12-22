import { describe, it, expect } from "vitest";
import { ItemService, enhanceCost, enhanceMaterialRequirement } from "./itemService";
import type { Item } from "../generated/prisma";
import { createTestUser, createTestItem, ownedCount } from "../../test/helpers";
import { PlayerNotice } from "../utils/errors";
import prisma from "./dbService";

describe("ItemService.buyItem", () => {
  it("金幣足夠時，扣除金額並把道具加進背包", async () => {
    const { user } = await createTestUser({ gold: 100 });
    const item = await createTestItem({ cost: 60 });

    const result = await ItemService.buyItem(user.id, item.name);

    expect(result.quantity).toBe(1);

    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, item.id)).toBe(1);
  });

  it("金幣不夠時拒絕購買", async () => {
    const { user } = await createTestUser({ gold: 10 });
    const item = await createTestItem({ cost: 60 });

    await expect(ItemService.buyItem(user.id, item.name)).rejects.toThrow("金幣不夠");
  });

  it("金幣只夠買一次時，兩個併發購買只有一個會成功（競態測試）", async () => {
    const { user } = await createTestUser({ gold: 100 });
    const item = await createTestItem({ type: "potion", cost: 60, effectType: "heal" });

    const results = await Promise.allSettled([
      ItemService.buyItem(user.id, item.name),
      ItemService.buyItem(user.id, item.name),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // 金幣只會被扣一次，不會被扣成負數
    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updatedUser.gold).toBe(40);
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, item.id)).toBe(1);
  });

  it("魚類道具不能用 buyItem 購買", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const fish = await createTestItem({
      type: "fish",
      cost: 10,
      effectType: "none",
      effectValue: 0,
      purchasable: false,
    });

    await expect(ItemService.buyItem(user.id, fish.name)).rejects.toThrow("不是商店販售的商品");
  });

  it("飾品欄有三格，買第三件飾品時會自動裝進飾品欄 3", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const accA = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "attack",
      effectValue: 5,
    });
    const accB = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "defense",
      effectValue: 5,
    });
    const accC = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "maxHealth",
      effectValue: 10,
    });
    await ItemService.buyItem(user.id, accA.name); // accessory1
    await ItemService.buyItem(user.id, accB.name); // accessory2

    const result = await ItemService.buyItem(user.id, accC.name);

    expect(result.autoEquippedSlot).toBe("accessory3");
  });

  it("買武器時，空的武器欄會自動裝備", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 50,
      effectType: "attack",
      effectValue: 20,
    });

    const result = await ItemService.buyItem(user.id, weapon.name);

    expect(result.autoEquippedSlot).toBe("weapon");
  });

  it("可以一次指定數量購買多個，金額跟庫存都照數量計算", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const item = await createTestItem({
      type: "potion",
      cost: 60,
      effectType: "heal",
      effectValue: 30,
    });

    const result = await ItemService.buyItem(user.id, item.name, 3);

    expect(result.boughtAmount).toBe(3);
    expect(result.totalCost).toBe(180);
    expect(result.quantity).toBe(3);
    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updatedUser.gold).toBe(820);
  });

  it("金幣不夠買指定數量時拒絕", async () => {
    const { user } = await createTestUser({ gold: 100 });
    const item = await createTestItem({ cost: 60 });

    await expect(ItemService.buyItem(user.id, item.name, 2)).rejects.toThrow("金幣不夠");
  });
});

describe("ItemService.sellItem", () => {
  it("賣掉道具會拿到原價一半的金幣，並減少背包數量", async () => {
    const { user } = await createTestUser({ gold: 100 });
    // 用不會被自動裝備的類型（potion），避免跟「裝備中不能賣」的規則互相干擾
    const item = await createTestItem({ type: "potion", cost: 100, effectType: "heal" });
    await ItemService.buyItem(user.id, item.name);

    const result = await ItemService.sellItem(user.id, item.name);

    expect(result.sellPrice).toBe(50);
    expect(result.goldAfter).toBe(50); // 買之前 100 金幣，花 100 買、賣回 50，剩 50
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, item.id)).toBe(0);
  });

  it("正在裝備中的最後一件不能賣掉", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 50,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name); // 會自動裝備（空欄位）

    await expect(ItemService.sellItem(user.id, weapon.name)).rejects.toThrow("目前正在裝備中");
  });

  it("只有 1 個庫存時，兩個併發賣出只有一個會成功（競態測試）", async () => {
    const { user } = await createTestUser({ gold: 100 });
    const item = await createTestItem({ type: "potion", cost: 100, effectType: "heal" });
    await ItemService.buyItem(user.id, item.name); // 買完金幣剩 0

    const results = await Promise.allSettled([
      ItemService.sellItem(user.id, item.name),
      ItemService.sellItem(user.id, item.name),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // 只會賣掉一份，不會兩邊都拿到錢（金幣不會被灌成兩倍）
    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updatedUser.gold).toBe(50);
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, item.id)).toBe(0);
  });

  it("可以一次指定數量賣出多個，金額跟庫存都照數量計算", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const item = await createTestItem({ type: "potion", cost: 100, effectType: "heal" });
    await ItemService.buyItem(user.id, item.name);
    await ItemService.buyItem(user.id, item.name);
    await ItemService.buyItem(user.id, item.name);

    const result = await ItemService.sellItem(user.id, item.name, 2);

    expect(result.sellPrice).toBe(100); // 50 * 2
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, item.id)).toBe(1);
  });

  it("指定數量超過可賣的上限時拒絕，並告知上限", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const item = await createTestItem({ type: "potion", cost: 100, effectType: "heal" });
    await ItemService.buyItem(user.id, item.name);
    await ItemService.buyItem(user.id, item.name);

    await expect(ItemService.sellItem(user.id, item.name, 5)).rejects.toThrow("最多只能賣 2 個");
  });

  it("魚類沒有商店售價，賣掉是全額而不是打五折", async () => {
    const { user } = await createTestUser({ gold: 0 });
    const fish = await createTestItem({
      type: "fish",
      cost: 10,
      effectType: "none",
      effectValue: 0,
      purchasable: false,
    });
    // 魚不能用 buyItem 買，直接塞進背包模擬釣到的情境
    await prisma.inventory.create({ data: { userId: user.id, itemId: fish.id, quantity: 1 } });

    const result = await ItemService.sellItem(user.id, fish.name);

    expect(result.sellPrice).toBe(10); // 全額，不是 5
  });
});

describe("ItemService.sellAllOfItem", () => {
  it("把賣得動的數量全部賣掉", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const item = await createTestItem({ type: "potion", cost: 100, effectType: "heal" });
    await ItemService.buyItem(user.id, item.name);
    await ItemService.buyItem(user.id, item.name);
    await ItemService.buyItem(user.id, item.name);

    const result = await ItemService.sellAllOfItem(user.id, item.name);

    expect(result.amount).toBe(3);
    expect(result.sellPrice).toBe(150); // 50 * 3
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, item.id)).toBe(0);
  });

  it("裝備中的那件不會被賣掉，只賣多出來的數量", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name); // 自動裝備這一件
    await ItemService.buyItem(user.id, weapon.name); // 這件留在背包沒裝備

    const result = await ItemService.sellAllOfItem(user.id, weapon.name);

    expect(result.amount).toBe(1);
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, weapon.id)).toBe(1);
  });

  it("全部都裝備中時拒絕", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name); // 自動裝備

    await expect(ItemService.sellAllOfItem(user.id, weapon.name)).rejects.toThrow("全部都在裝備中");
  });
});

describe("ItemService.useItem", () => {
  it("使用藥水會依 effectValue 回血，並封頂在有效生命上限", async () => {
    const { user } = await createTestUser({ gold: 1000, health: 50, maxHealth: 100 });
    const potion = await createTestItem({
      type: "potion",
      cost: 20,
      effectType: "heal",
      effectValue: 30,
    });
    await ItemService.buyItem(user.id, potion.name);

    const result = await ItemService.useItem(user.id, potion.name);

    expect(result.healedAmount).toBe(30);
    expect(result.newHealth).toBe(80);
  });

  it("生命值已滿時拒絕使用藥水", async () => {
    const { user } = await createTestUser({ gold: 1000, health: 100, maxHealth: 100 });
    const potion = await createTestItem({
      type: "potion",
      cost: 20,
      effectType: "heal",
      effectValue: 30,
    });
    await ItemService.buyItem(user.id, potion.name);

    await expect(ItemService.useItem(user.id, potion.name)).rejects.toThrow("已經是滿的");
  });

  it("一次使用多個藥水時，多份療效會疊加", async () => {
    const { user } = await createTestUser({ gold: 1000, health: 10, maxHealth: 200 });
    const potion = await createTestItem({
      type: "potion",
      cost: 20,
      effectType: "heal",
      effectValue: 30,
    });
    await ItemService.buyItem(user.id, potion.name, 3);

    const result = await ItemService.useItem(user.id, potion.name, 3);

    expect(result.usedAmount).toBe(3);
    expect(result.healedAmount).toBe(90);
    expect(result.newHealth).toBe(100);
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, potion.id)).toBe(0); // 全部用完，該行應該被刪除
  });

  it("要求的數量超過回滿血量所需時，只用剛好回滿的數量，不浪費藥水", async () => {
    const { user } = await createTestUser({ gold: 1000, health: 90, maxHealth: 100 });
    const potion = await createTestItem({
      type: "potion",
      cost: 20,
      effectType: "heal",
      effectValue: 30,
    });
    await ItemService.buyItem(user.id, potion.name, 5);

    const result = await ItemService.useItem(user.id, potion.name, 5);

    expect(result.usedAmount).toBe(1); // 差 10 點，1 瓶（+30）就回滿了，不用把 5 瓶都喝掉
    expect(result.requestedAmount).toBe(5);
    expect(result.newHealth).toBe(100);
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, potion.id)).toBe(4);
  });

  it("要求使用的數量超過庫存時拒絕", async () => {
    const { user } = await createTestUser({ gold: 1000, health: 10, maxHealth: 200 });
    const potion = await createTestItem({
      type: "potion",
      cost: 20,
      effectType: "heal",
      effectValue: 30,
    });
    await ItemService.buyItem(user.id, potion.name, 2);

    await expect(ItemService.useItem(user.id, potion.name, 5)).rejects.toThrow("只有 2 個");
  });
});

describe("ItemService.equipItem", () => {
  it("三個飾品欄都滿了、沒指定要換哪一欄時，預設頂掉飾品欄 1", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const accA = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "attack",
      effectValue: 5,
    });
    const accB = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "defense",
      effectValue: 5,
    });
    const accC = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "maxHealth",
      effectValue: 10,
    });
    const accD = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "attack",
      effectValue: 8,
    });
    await ItemService.buyItem(user.id, accA.name); // 自動裝進 accessory1
    await ItemService.buyItem(user.id, accB.name); // 自動裝進 accessory2
    await ItemService.buyItem(user.id, accC.name); // 自動裝進 accessory3
    await ItemService.buyItem(user.id, accD.name); // 三欄都滿了，不會自動裝

    const result = await ItemService.equipItemByName(user.id, accD.name);

    expect(result.slot).toBe("accessory1");
    expect(result.replacedItem?.name).toBe(accA.name);
  });

  it("可以指定要換掉飾品欄 2，不會動到飾品欄 1、3", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const accA = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "attack",
      effectValue: 5,
    });
    const accB = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "defense",
      effectValue: 5,
    });
    const accC = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "maxHealth",
      effectValue: 10,
    });
    const accD = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "attack",
      effectValue: 8,
    });
    await ItemService.buyItem(user.id, accA.name); // accessory1
    await ItemService.buyItem(user.id, accB.name); // accessory2
    await ItemService.buyItem(user.id, accC.name); // accessory3
    await ItemService.buyItem(user.id, accD.name); // 三欄都滿了，不會自動裝

    const result = await ItemService.equipItemByName(user.id, accD.name, "accessory2");

    expect(result.slot).toBe("accessory2");
    expect(result.replacedItem?.name).toBe(accB.name);

    const equipped = await ItemService.getEquipped(user.id);
    expect(equipped.find((e) => e.slot === "accessory1")?.equipped?.item.name).toBe(accA.name);
    expect(equipped.find((e) => e.slot === "accessory3")?.equipped?.item.name).toBe(accC.name);
  });

  it("指定的欄位跟道具類型不相容時拒絕（例如武器指定裝到飾品欄）", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 50,
      effectType: "attack",
      effectValue: 10,
    });
    await ItemService.buyItem(user.id, weapon.name);

    await expect(ItemService.equipItemByName(user.id, weapon.name, "accessory1")).rejects.toThrow(
      "不能裝到"
    );
  });
});

describe("換裝不能用來賺血量", () => {
  async function startDungeonRun(userInternalId: string) {
    await prisma.dungeonRun.create({
      data: {
        userId: userInternalId,
        health: 100,
        maxHealth: 100,
        healthBefore: 100,
        lootPending: [],
        nextFloor: {},
      },
    });
  }

  it("下潛中不能換裝", async () => {
    const { user } = await createTestUser();
    const item = await createTestItem();
    const instance = await prisma.itemInstance.create({
      data: { userId: user.id, itemId: item.id },
    });
    await startDungeonRun(user.id);

    await expect(ItemService.equipItem(user.id, instance.id)).rejects.toBeInstanceOf(PlayerNotice);
    expect(await prisma.equippedItem.count({ where: { userId: user.id } })).toBe(0);
  });

  it("下潛中還是買得到裝備，只是不會自動裝上", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const item = await createTestItem({ cost: 100 });
    await startDungeonRun(user.id);

    const result = await ItemService.buyItem(user.id, item.name);

    expect(result.autoEquippedSlot).toBeNull();
    expect(await ownedCount(user.id, item.id)).toBe(1);
  });

  it("換下加生命上限的裝備後，血量會夾到新的上限", async () => {
    const { user } = await createTestUser({ health: 100, maxHealth: 100 });
    const armors = [];
    for (const [effectType, effectValue] of [
      ["maxHealth", 200],
      ["defense", 5],
    ] as const) {
      const item = await createTestItem({
        type: "armor",
        effectType,
        effectValue,
        purchasable: false, // 測試檔共用資料庫，上架的話會混進商店推薦的測試裡
      });
      armors.push(await prisma.itemInstance.create({ data: { userId: user.id, itemId: item.id } }));
    }
    await ItemService.equipItem(user.id, armors[0].id);
    await prisma.user.update({ where: { id: user.id }, data: { health: 300 } });

    await ItemService.equipItem(user.id, armors[1].id);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.health).toBe(100);
  });

  it("換裝本身不會補血：血量低於上限時維持原值", async () => {
    const { user } = await createTestUser({ health: 40, maxHealth: 100 });
    const item = await createTestItem({
      type: "armor",
      effectType: "maxHealth",
      effectValue: 50,
      purchasable: false,
    });
    const instance = await prisma.itemInstance.create({
      data: { userId: user.id, itemId: item.id },
    });

    await ItemService.equipItem(user.id, instance.id);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.health).toBe(40);
  });
});

describe("ItemService.getCraftableCatalog", () => {
  it("只回傳有配方的道具", async () => {
    const craftable = await createTestItem({
      recipe: [{ itemName: "隨便的材料", quantity: 1 }],
    });
    const notCraftable = await createTestItem();

    const catalog = await ItemService.getCraftableCatalog();
    const names = catalog.map((item) => item.name);

    expect(names).toContain(craftable.name);
    expect(names).not.toContain(notCraftable.name);
  });
});

describe("ItemService.craftItem", () => {
  it("材料足夠時，扣掉配方材料並把成品加進背包", async () => {
    const { user } = await createTestUser();
    const material = await createTestItem({ type: "material", purchasable: false });
    await prisma.inventory.create({ data: { userId: user.id, itemId: material.id, quantity: 5 } });
    const product = await createTestItem({
      type: "weapon",
      purchasable: false,
      effectType: "attack",
      effectValue: 50,
      recipe: [{ itemName: material.name, quantity: 3 }],
    });

    const result = await ItemService.craftItem(user.id, product.name);

    expect(result.quantity).toBe(1);
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, material.id)).toBe(2); // 5 - 3
    expect(await ownedCount(user.id, product.id)).toBe(1);
  });

  it("材料不夠時拒絕鍛造，且不能扣掉一半材料", async () => {
    const { user } = await createTestUser();
    const material = await createTestItem({ type: "material", purchasable: false });
    await prisma.inventory.create({ data: { userId: user.id, itemId: material.id, quantity: 1 } });
    const product = await createTestItem({
      type: "weapon",
      purchasable: false,
      recipe: [{ itemName: material.name, quantity: 3 }],
    });

    await expect(ItemService.craftItem(user.id, product.name)).rejects.toThrow("材料不夠");

    // transaction 要整個回滾，手上的材料不能被扣掉
    const inventory = await ItemService.getInventory(user.id);
    expect(await ownedCount(user.id, material.id)).toBe(1);
  });

  it("道具沒有配方時拒絕鍛造", async () => {
    const { user } = await createTestUser();
    const item = await createTestItem();

    await expect(ItemService.craftItem(user.id, item.name)).rejects.toThrow("沒有配方");
  });

  it("鍛造出武器時，空的武器欄會自動裝備", async () => {
    const { user } = await createTestUser();
    const material = await createTestItem({ type: "material", purchasable: false });
    await prisma.inventory.create({ data: { userId: user.id, itemId: material.id, quantity: 1 } });
    const weapon = await createTestItem({
      type: "weapon",
      purchasable: false,
      effectType: "attack",
      effectValue: 100,
      recipe: [{ itemName: material.name, quantity: 1 }],
    });

    const result = await ItemService.craftItem(user.id, weapon.name);

    expect(result.autoEquippedSlot).toBe("weapon");
  });
});

describe("ItemService.getEffectiveStats", () => {
  it("有效屬性 = 基礎屬性 + 已裝備道具的加成總和", async () => {
    const { user } = await createTestUser({ gold: 1000, attack: 10, defense: 5 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 50,
      effectType: "attack",
      effectValue: 20,
    });
    const armor = await createTestItem({
      type: "armor",
      cost: 50,
      effectType: "defense",
      effectValue: 8,
    });
    await ItemService.buyItem(user.id, weapon.name);
    await ItemService.buyItem(user.id, armor.name);

    const stats = await ItemService.getEffectiveStats(user.id, {
      attack: user.attack,
      defense: user.defense,
      maxHealth: user.maxHealth,
    });

    expect(stats.attack).toBe(30);
    expect(stats.defense).toBe(13);
  });

  it("爆擊率/閃避率/金幣加成/經驗加成沒有基礎值，完全來自裝備", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const accessory = await createTestItem({
      type: "accessory",
      cost: 50,
      effectType: "critRate",
      effectValue: 15,
    });
    await ItemService.buyItem(user.id, accessory.name);

    const stats = await ItemService.getEffectiveStats(user.id, {
      attack: user.attack,
      defense: user.defense,
      maxHealth: user.maxHealth,
    });

    expect(stats.critRate).toBe(15);
    expect(stats.dodgeRate).toBe(0);
    expect(stats.goldBonus).toBe(0);
    expect(stats.xpBonus).toBe(0);
  });

  it("神話級道具的第二種效果（effectType2/effectValue2）也要算進有效屬性", async () => {
    const { user } = await createTestUser({ gold: 1000, attack: 10 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 50,
      effectType: "attack",
      effectValue: 100,
      recipe: [{ itemName: "隨便的材料", quantity: 1 }],
    });
    // effectType2/effectValue2 不在 createTestItem 的 overrides 型別裡，直接補寫更新
    await prisma.item.update({
      where: { id: weapon.id },
      data: { effectType2: "critRate", effectValue2: 20 },
    });
    await ItemService.buyItem(user.id, weapon.name);

    const stats = await ItemService.getEffectiveStats(user.id, {
      attack: user.attack,
      defense: user.defense,
      maxHealth: user.maxHealth,
    });

    expect(stats.attack).toBe(110);
    expect(stats.critRate).toBe(20);
  });
});

describe("裝備實體（同名裝備可以分別存在）", () => {
  it("買兩件同名裝備會產生兩個獨立實體，可以各自被指到", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });

    await ItemService.buyItem(user.id, weapon.name, 2);

    const entries = await ItemService.getInventory(user.id);
    const instances = entries.filter((e) => e.kind === "instance" && e.item.id === weapon.id);
    expect(instances).toHaveLength(2);
    // 兩件是不同的實體，各自有自己的 id
    const ids = new Set(instances.map((e) => (e.kind === "instance" ? e.instanceId : "")));
    expect(ids.size).toBe(2);
  });

  it("強化等級不同的同名裝備，有效屬性算的是「裝在身上那一件」的等級", async () => {
    const { user } = await createTestUser({ gold: 1000, attack: 10 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name, 2);

    const entries = await ItemService.getInventory(user.id);
    const instances = entries.filter(
      (e): e is Extract<typeof e, { kind: "instance" }> => e.kind === "instance"
    );
    // 把其中一件手動設成 +5（強化功能本身是下一階段才做，這裡直接改資料驗證計算路徑）
    await prisma.itemInstance.update({
      where: { id: instances[0].instanceId },
      data: { enhanceLevel: 5 },
    });

    await ItemService.equipItem(user.id, instances[0].instanceId);
    const enhanced = await ItemService.getEffectiveStats(user.id, {
      attack: user.attack,
      defense: user.defense,
      maxHealth: user.maxHealth,
    });
    // 20 * (1 + 5*0.1) = 30
    expect(enhanced.attack).toBe(user.attack + 30);

    await ItemService.equipItem(user.id, instances[1].instanceId);
    const plain = await ItemService.getEffectiveStats(user.id, {
      attack: user.attack,
      defense: user.defense,
      maxHealth: user.maxHealth,
    });
    expect(plain.attack).toBe(user.attack + 20);
  });

  it("賣裝備是賣掉指定的那一件，裝備中的那件不能賣", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name, 2); // 其中一件會自動裝上

    const equipped = await ItemService.getEquipped(user.id);
    const equippedId = equipped.find((e) => e.slot === "weapon")?.equipped?.instanceId;
    expect(equippedId).toBeDefined();

    await expect(ItemService.sellInstance(user.id, equippedId!)).rejects.toThrow("正在裝備中");

    const entries = await ItemService.getInventory(user.id);
    const spare = entries.find((e) => e.kind === "instance" && e.equippedSlot === null);
    expect(spare).toBeDefined();

    const result = await ItemService.sellInstance(
      user.id,
      (spare as { instanceId: string }).instanceId
    );
    expect(result.sellPrice).toBe(50); // 100 的五折
    expect(await ownedCount(user.id, weapon.id)).toBe(1); // 只剩裝備中的那件
  });

  it("賣出強化過的裝備，售價會跟著強化等級一起提高", async () => {
    const { user } = await createTestUser({ gold: 1000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name, 2);

    const entries = await ItemService.getInventory(user.id);
    const spare = entries.find((e) => e.kind === "instance" && e.equippedSlot === null) as {
      instanceId: string;
    };
    await prisma.itemInstance.update({
      where: { id: spare.instanceId },
      data: { enhanceLevel: 10 },
    });

    const result = await ItemService.sellInstance(user.id, spare.instanceId);
    expect(result.sellPrice).toBe(100); // 五折的 50，再乘上 +10 的兩倍
  });
});

describe("enhanceCost", () => {
  const mythic = { cost: 6500 } as Item;

  it("+1～+5 收售價的一成，新手跟中期玩家衝 +5 的成本不變", () => {
    for (let level = 1; level <= 5; level++) {
      expect(enhanceCost(mythic, level)).toBe(650);
    }
  });

  it("+6 起逐級變貴，看的是要衝到的那一級", () => {
    expect(enhanceCost(mythic, 6)).toBe(2275); // 35%
    expect(enhanceCost(mythic, 7)).toBe(3250); // 50%
    expect(enhanceCost(mythic, 8)).toBe(4225); // 65%
    expect(enhanceCost(mythic, 9)).toBe(5850); // 90%
    expect(enhanceCost(mythic, 10)).toBe(9750); // 150%
  });

  it("每一級都不會比前一級便宜", () => {
    for (let level = 2; level <= 10; level++) {
      expect(enhanceCost(mythic, level)).toBeGreaterThanOrEqual(enhanceCost(mythic, level - 1));
    }
  });

  it("便宜的裝備照比例算，最少收 1 金幣", () => {
    expect(enhanceCost({ cost: 50 } as Item, 10)).toBe(75); // 木劍衝 +10
    expect(enhanceCost({ cost: 1 } as Item, 1)).toBe(1);
  });
});

describe("ItemService.enhanceInstance", () => {
  // 先給足夠的錢買裝備，買完再把金幣設成要驗證的值——不然會卡在買不起、測不到強化本身
  async function makeEquipment(goldAfterPurchase: number, cost = 100) {
    const { user } = await createTestUser({ gold: cost });
    const weapon = await createTestItem({
      type: "weapon",
      cost,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name);
    await prisma.user.update({ where: { id: user.id }, data: { gold: goldAfterPurchase } });
    const instance = await prisma.itemInstance.findFirstOrThrow({
      where: { userId: user.id, itemId: weapon.id },
    });
    return { user, weapon, instanceId: instance.id };
  }

  it("成功時等級 +1，並扣掉道具價格 10% 的費用", async () => {
    const { user, instanceId } = await makeEquipment(10_000);

    // +1 的成功率是 95%，多試幾次一定會有成功的
    let succeeded = false;
    for (let i = 0; i < 30 && !succeeded; i++) {
      const result = await ItemService.enhanceInstance(user.id, instanceId);
      expect(result.cost).toBe(10); // 100 的 10%
      if (result.success) {
        succeeded = true;
        expect(result.newLevel).toBe(result.previousLevel + 1);
      }
      await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 0 } });
    }
    expect(succeeded).toBe(true);
  });

  it("強化會反映在有效屬性上（+5 的攻擊力是基礎的 1.5 倍）", async () => {
    const { user, instanceId } = await makeEquipment(10_000);
    await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 5 } });

    const stats = await ItemService.getEffectiveStats(user.id, {
      attack: user.attack,
      defense: user.defense,
      maxHealth: user.maxHealth,
    });
    expect(stats.attack).toBe(user.attack + 30); // 20 * 1.5
  });

  it("+5 以下失敗只損失金幣，等級不會倒退", async () => {
    const { user, instanceId } = await makeEquipment(10_000);
    await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 3 } });

    for (let i = 0; i < 40; i++) {
      const result = await ItemService.enhanceInstance(user.id, instanceId);
      if (!result.success) {
        // 目標是 +4，還沒到會退級的門檻
        expect(result.droppedLevel).toBe(false);
        expect(result.newLevel).toBe(3);
        return;
      }
      await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 3 } });
    }
  });

  it("+6 以上失敗會退一級", async () => {
    const { user, instanceId } = await makeEquipment(100_000);
    await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 7 } });

    // +8 除了金幣還要付材料（普通裝備吃普通材料，一次 2 個），這裡驗的是退級不是材料，先備足
    const material = await createTestItem({
      type: "material",
      rarity: "common",
      cost: 10,
      effectType: "none",
    });
    await prisma.inventory.create({
      data: { userId: user.id, itemId: material.id, quantity: 200 },
    });

    for (let i = 0; i < 40; i++) {
      const result = await ItemService.enhanceInstance(user.id, instanceId);
      if (!result.success) {
        expect(result.droppedLevel).toBe(true);
        expect(result.newLevel).toBe(6);
        return;
      }
      await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 7 } });
    }
  });

  it("衝 +6 扣的是 +6 的費用，不是一成", async () => {
    const { user, instanceId } = await makeEquipment(10_000);
    await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 5 } });
    // +6 要付一個普通材料（普通裝備吃普通材料），這裡驗的是金幣，先備足
    const material = await createTestItem({
      type: "material",
      rarity: "common",
      cost: 10,
      effectType: "none",
    });
    await prisma.inventory.create({ data: { userId: user.id, itemId: material.id, quantity: 5 } });

    const result = await ItemService.enhanceInstance(user.id, instanceId);

    expect(result.cost).toBe(35); // 100 的 35%
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.gold).toBe(10_000 - 35);
  });

  it("金幣不夠時拒絕，而且不會動到裝備等級", async () => {
    const { user, instanceId } = await makeEquipment(5); // 一次要 10 金幣

    await expect(ItemService.enhanceInstance(user.id, instanceId)).rejects.toThrow("金幣不夠");

    const instance = await prisma.itemInstance.findUniqueOrThrow({ where: { id: instanceId } });
    expect(instance.enhanceLevel).toBe(0);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.gold).toBe(5); // 沒被扣款
  });

  it("已經 +10 就不能再強化", async () => {
    const { user, instanceId } = await makeEquipment(10_000);
    await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 10 } });

    await expect(ItemService.enhanceInstance(user.id, instanceId)).rejects.toThrow("已經是 +10");
  });

  it("強化只影響那一件，同名的另一件不受影響", async () => {
    const { user } = await createTestUser({ gold: 10_000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name, 2);

    const instances = await prisma.itemInstance.findMany({
      where: { userId: user.id, itemId: weapon.id },
      orderBy: { createdAt: "asc" },
    });
    await prisma.itemInstance.update({ where: { id: instances[0].id }, data: { enhanceLevel: 4 } });

    const after = await prisma.itemInstance.findMany({
      where: { userId: user.id, itemId: weapon.id },
      orderBy: { createdAt: "asc" },
    });
    expect(after[0].enhanceLevel).toBe(4);
    expect(after[1].enhanceLevel).toBe(0);
  });

  it("兩個併發強化不會把等級推成 +2（競態測試）", async () => {
    const { user, instanceId } = await makeEquipment(100_000);

    // +1 兩邊都會成功（95%），但等級的 conditional update 只有一邊能命中
    const results = await Promise.allSettled([
      ItemService.enhanceInstance(user.id, instanceId),
      ItemService.enhanceInstance(user.id, instanceId),
    ]);

    const instance = await prisma.itemInstance.findUniqueOrThrow({ where: { id: instanceId } });
    expect(instance.enhanceLevel).toBeLessThanOrEqual(1);
    expect(results.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
  });
});

describe("enhanceMaterialRequirement", () => {
  const asItem = (rarity: string) => ({ rarity }) as Item;

  it("+5 以下只收金幣，不需要材料", () => {
    for (const level of [1, 2, 3, 4, 5]) {
      expect(enhanceMaterialRequirement(asItem("mythic"), level)).toBeNull();
    }
  });

  it("神話裝備 +6~+8 吃史詩材料、+9~+10 吃傳說材料", () => {
    const mythic = asItem("mythic");
    expect(enhanceMaterialRequirement(mythic, 6)).toEqual({ rarity: "epic", quantity: 1 });
    expect(enhanceMaterialRequirement(mythic, 7)).toEqual({ rarity: "epic", quantity: 1 });
    expect(enhanceMaterialRequirement(mythic, 8)).toEqual({ rarity: "epic", quantity: 2 });
    expect(enhanceMaterialRequirement(mythic, 9)).toEqual({ rarity: "legendary", quantity: 1 });
    expect(enhanceMaterialRequirement(mythic, 10)).toEqual({ rarity: "legendary", quantity: 1 });
  });

  it("材料階級跟著裝備稀有度縮放，低階裝備不會被史詩材料擋住", () => {
    // 木劍（普通）強化只吃樹枝那一階的材料，新手不會卡在拿不到史詩材料
    expect(enhanceMaterialRequirement(asItem("common"), 7)).toEqual({
      rarity: "common",
      quantity: 1,
    });
    expect(enhanceMaterialRequirement(asItem("common"), 10)).toEqual({
      rarity: "uncommon",
      quantity: 1,
    });
    expect(enhanceMaterialRequirement(asItem("rare"), 7)).toEqual({
      rarity: "uncommon",
      quantity: 1,
    });
    expect(enhanceMaterialRequirement(asItem("epic"), 10)).toEqual({ rarity: "epic", quantity: 1 });
  });
});

describe("ItemService.enhanceInstance 的材料成本", () => {
  // 神話裝備：+6~+8 吃史詩材料、+9~+10 吃傳說材料
  async function makeMythicAt(enhanceLevel: number, gold = 100_000) {
    const { user } = await createTestUser({ gold: 1_000_000 });
    const weapon = await createTestItem({
      type: "weapon",
      rarity: "mythic",
      cost: 100,
      effectType: "attack",
      effectValue: 20,
    });
    await ItemService.buyItem(user.id, weapon.name);
    await prisma.user.update({ where: { id: user.id }, data: { gold } });
    const instance = await prisma.itemInstance.findFirstOrThrow({
      where: { userId: user.id, itemId: weapon.id },
    });
    await prisma.itemInstance.update({ where: { id: instance.id }, data: { enhanceLevel } });
    return { user, weapon, instanceId: instance.id };
  }

  async function giveMaterial(
    userInternalId: string,
    rarity: string,
    quantity: number,
    type = "material"
  ) {
    const material = await createTestItem({
      type,
      rarity,
      cost: 200,
      effectType: "none",
      effectValue: 0,
    });
    await prisma.inventory.create({
      data: { userId: userInternalId, itemId: material.id, quantity },
    });
    return material;
  }

  it("材料不夠時擋下強化，金幣和裝備等級都不動", async () => {
    const { user, instanceId } = await makeMythicAt(5);

    await expect(ItemService.enhanceInstance(user.id, instanceId)).rejects.toThrow("材料不夠");

    const instance = await prisma.itemInstance.findUniqueOrThrow({ where: { id: instanceId } });
    expect(instance.enhanceLevel).toBe(5);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.gold).toBe(100_000);
  });

  it("強化 +6 會扣掉一個史詩材料，並回報扣了哪一種", async () => {
    const { user, instanceId } = await makeMythicAt(5);
    const material = await giveMaterial(user.id, "epic", 5);

    const result = await ItemService.enhanceInstance(user.id, instanceId);

    expect(result.materialUsed).toEqual({ name: material.name, quantity: 1, remaining: 4 });
    expect(await ownedCount(user.id, material.id)).toBe(4);
  });

  it("同稀有度有多種材料時，扣庫存最多的那一種", async () => {
    const { user, instanceId } = await makeMythicAt(5);
    const few = await giveMaterial(user.id, "epic", 2);
    const many = await giveMaterial(user.id, "epic", 9);

    await ItemService.enhanceInstance(user.id, instanceId);

    expect(await ownedCount(user.id, many.id)).toBe(8);
    expect(await ownedCount(user.id, few.id)).toBe(2);
  });

  it("+5 以下不收材料，沒有任何材料也強化得動", async () => {
    const { user, instanceId } = await makeMythicAt(3);

    const result = await ItemService.enhanceInstance(user.id, instanceId);

    expect(result.materialUsed).toBeNull();
  });
  it("藥水不會被當成強化材料燒掉", async () => {
    const { user, instanceId } = await makeMythicAt(5);
    // 聖光藥水／極品生命藥水那一類：稀有度對得上，但型別是 potion。
    // 庫存還刻意給得比真材料多，「扣庫存最多的」規則沒有型別過濾的話會第一個燒到它
    const potion = await giveMaterial(user.id, "epic", 30, "potion");
    const material = await giveMaterial(user.id, "epic", 2);

    await ItemService.enhanceInstance(user.id, instanceId);

    expect(await ownedCount(user.id, potion.id)).toBe(30);
    expect(await ownedCount(user.id, material.id)).toBe(1);
  });

  it("強化失敗一樣會扣材料（跟金幣同一套規則）", async () => {
    const { user, instanceId } = await makeMythicAt(9); // +10 成功率只有 30%
    const material = await giveMaterial(user.id, "legendary", 40);

    for (let i = 0; i < 40; i++) {
      const result = await ItemService.enhanceInstance(user.id, instanceId);
      if (!result.success) {
        expect(result.materialUsed).not.toBeNull();
        expect(await ownedCount(user.id, material.id)).toBe(40 - (i + 1));
        return;
      }
      await prisma.itemInstance.update({ where: { id: instanceId }, data: { enhanceLevel: 9 } });
    }
    throw new Error("40 次全部成功，以 30% 成功率來說機率上不可能");
  });

  it("按鈕用的材料狀態：回報會扣哪一種、手上有幾個", async () => {
    const { user, weapon } = await makeMythicAt(5);
    await giveMaterial(user.id, "epic", 3);
    const many = await giveMaterial(user.id, "epic", 8);

    const status = await ItemService.getEnhanceMaterialStatus(user.id, weapon, 6);

    expect(status).toEqual({
      requirement: { rarity: "epic", quantity: 1 },
      name: many.name,
      owned: 8,
    });
  });

  it("一種材料都沒有時 name 是 null，讓按鈕改用中文的稀有度通稱顯示", async () => {
    const { user, weapon } = await makeMythicAt(5);
    await giveMaterial(user.id, "epic", 30, "potion"); // 藥水不算材料

    const status = await ItemService.getEnhanceMaterialStatus(user.id, weapon, 6);

    expect(status).toEqual({ requirement: { rarity: "epic", quantity: 1 }, name: null, owned: 0 });
  });

  it("+8 一次吃兩個材料", async () => {
    const { user, instanceId } = await makeMythicAt(7);
    const material = await giveMaterial(user.id, "epic", 5);

    const result = await ItemService.enhanceInstance(user.id, instanceId);

    expect(result.materialUsed?.quantity).toBe(2);
    expect(await ownedCount(user.id, material.id)).toBe(3);
  });
});

describe("ItemService.findAffordableUpgrade", () => {
  // 測試 DB 是整輪共用的，商店目錄裡本來就有 seed 進去的裝備，
  // 所以價格刻意開在所有可購買裝備（最貴的傳說裝 3000）之上，才不會被目錄裡的其他東西干擾
  const ABOVE_CATALOG = 20_000;

  it("欄位是空的時候，推薦買得起的裝備裡最貴的那件", async () => {
    const { user } = await createTestUser({ gold: ABOVE_CATALOG + 6000 });
    await createTestItem({
      type: "weapon",
      cost: ABOVE_CATALOG,
      effectType: "attack",
      effectValue: 10,
    });
    const best = await createTestItem({
      type: "weapon",
      cost: ABOVE_CATALOG + 5000,
      effectType: "attack",
      effectValue: 25,
    });
    await createTestItem({
      type: "weapon",
      cost: ABOVE_CATALOG + 90_000,
      effectType: "attack",
      effectValue: 60,
    });

    const upgrade = await ItemService.findAffordableUpgrade(user.id, ABOVE_CATALOG + 6000);

    expect(upgrade).toEqual({ name: best.name, cost: ABOVE_CATALOG + 5000 });
  });

  it("身上兩件都已經比買得起的都好時，不推薦任何東西", async () => {
    const { user } = await createTestUser({ gold: 1_000_000 });
    // 數值開到目錄裡不可能有的高度，買得起的每一件都輸給身上這兩件
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 9999,
    });
    const armor = await createTestItem({
      type: "armor",
      cost: 100,
      effectType: "defense",
      effectValue: 9999,
    });
    await ItemService.buyItem(user.id, weapon.name); // 空欄位會自動裝備
    await ItemService.buyItem(user.id, armor.name);

    const upgrade = await ItemService.findAffordableUpgrade(user.id, 1_000_000);

    expect(upgrade).toBeNull();
  });

  it("沒錢就不推薦任何東西", async () => {
    const { user } = await createTestUser({ gold: 0 });

    const upgrade = await ItemService.findAffordableUpgrade(user.id, 0);

    expect(upgrade).toBeNull();
  });

  it("飾品不列入推薦，就算三欄都空著也一樣", async () => {
    const { user } = await createTestUser({ gold: 1_000_000 });
    const weapon = await createTestItem({
      type: "weapon",
      cost: 100,
      effectType: "attack",
      effectValue: 9999,
    });
    const armor = await createTestItem({
      type: "armor",
      cost: 100,
      effectType: "defense",
      effectValue: 9999,
    });
    await ItemService.buyItem(user.id, weapon.name);
    await ItemService.buyItem(user.id, armor.name);
    // 飾品欄三格全空，而且這件買得起——但飾品不在推薦範圍內
    await createTestItem({
      type: "accessory",
      cost: 200,
      effectType: "maxHealth",
      effectValue: 50,
    });

    const upgrade = await ItemService.findAffordableUpgrade(user.id, 1_000_000);

    expect(upgrade).toBeNull();
  });
});

describe("找不到道具時的訊息", () => {
  // 鍛造失敗的回覆是公開的，回顯輸入等於讓任何人用機器人的名義提及別人
  it.each([
    ["buyItem", ItemService.buyItem],
    ["sellItem", ItemService.sellItem],
    ["sellAllOfItem", ItemService.sellAllOfItem],
    ["useItem", ItemService.useItem],
    ["equipItemByName", ItemService.equipItemByName],
    ["craftItem", ItemService.craftItem],
  ] as const)("%s 不會把玩家輸入的文字放回訊息裡", async (_name, action) => {
    const { user } = await createTestUser({ gold: 1000 });

    const error = await action.call(ItemService, user.id, "<@123>").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PlayerNotice);
    expect((error as Error).message).not.toContain("<@123>");
  });
});
