// 找出「有帳號但沒拿到新手背包」的玩家（唯讀，不會補發）。
//
// 以前 /rpg profile 會替沒玩過的人直接建帳號，但不發新手背包；之後 /rpg start 看到帳號已存在，
// 就再也不會發了。這支腳本只列出名單，要不要補發由作者決定。
import prisma from "../services/dbService";

async function findKitlessUsers() {
  try {
    const users = await prisma.user.findMany({
      where: { itemInstances: { none: {} }, inventory: { none: {} }, lastBattle: null },
      orderBy: { createdAt: "asc" },
    });

    console.log(`沒有任何道具、也沒打過戰鬥的帳號：${users.length} 個`);
    for (const user of users) {
      console.log(`${user.userId}\t${user.username}\t${user.createdAt.toISOString()}`);
    }
  } catch (error) {
    console.error("查詢資料庫時出錯:", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

findKitlessUsers();
