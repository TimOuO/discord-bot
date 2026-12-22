import { describe, it, expect, vi, afterEach } from "vitest";
import {
  PlayerNotice,
  UNEXPECTED_ERROR_MESSAGE,
  describeCommandError,
  isPlayerNotice,
} from "./errors";

describe("PlayerNotice", () => {
  it("認得出自己", () => {
    expect(isPlayerNotice(new PlayerNotice("還要等 30 秒"))).toBe(true);
  });

  it("一般的 Error 不算玩家提示——那種才是真的要有人來看的", () => {
    expect(isPlayerNotice(new Error("connect ECONNREFUSED"))).toBe(false);
    expect(isPlayerNotice(new TypeError("undefined is not a function"))).toBe(false);
  });

  it("完全不是 Error 的東西也不算", () => {
    expect(isPlayerNotice("字串")).toBe(false);
    expect(isPlayerNotice(null)).toBe(false);
    expect(isPlayerNotice(undefined)).toBe(false);
  });

  it("訊息原封不動保留，因為那就是要顯示給玩家看的內容", () => {
    expect(new PlayerNotice("🎣 魚餌還沒準備好").message).toBe("🎣 魚餌還沒準備好");
  });
});

describe("describeCommandError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("玩家提示原樣顯示，不寫進錯誤 log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(describeCommandError("測試", new PlayerNotice("金幣不夠"))).toBe("金幣不夠");
    expect(log).not.toHaveBeenCalled();
  });

  it("真的錯誤只給固定文字，原始訊息留在 log 裡", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = new Error("Invalid `prisma.user.update()` in /home/ubuntu/dc-bot/src/x.ts");

    const message = describeCommandError("測試", error);

    expect(message).toBe(UNEXPECTED_ERROR_MESSAGE);
    expect(message).not.toContain("prisma");
    expect(log).toHaveBeenCalledWith("測試:", error);
  });
});
