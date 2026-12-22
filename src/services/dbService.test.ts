import { describe, it, expect } from "vitest";
import prisma from "./dbService";
import { uniqueId } from "../../test/helpers";

describe("交易進行中的全域 prisma（釘住驅動行為，見 docs/adr/0006）", () => {
  it("在 callback 裡用全域 prisma 寫入，會跟著交易一起被撤銷", async () => {
    const userId = uniqueId("tx-leak");

    await expect(
      prisma.$transaction(async () => {
        // 這正是 ADR 0006 禁止的寫法。呼叫端拿到的是「成功」，但資料之後會消失
        await prisma.user.create({ data: { userId, username: "會消失的玩家" } });
        throw new Error("模擬 rollback");
      })
    ).rejects.toThrow("模擬 rollback");

    // 這裡開始失敗的話，代表升級後驅動的行為變了，ADR 0006 要重新評估
    expect(await prisma.user.findUnique({ where: { userId } })).toBeNull();
  });
});
