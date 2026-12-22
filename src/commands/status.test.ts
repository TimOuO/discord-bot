import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ChatInputCommandInteraction } from "discord.js";

const config = vi.hoisted(() => ({ ownerUserId: undefined as string | undefined }));
vi.mock("../config", () => ({ config }));

import status from "./status";

async function runAs(userId: string) {
  const setPresence = vi.fn();
  const reply = vi.fn().mockResolvedValue(undefined);
  const interaction = {
    user: { id: userId },
    client: { user: { setPresence } },
    options: {
      getString: (name: string) => ({ type: "PLAYING", content: "測試" })[name] ?? null,
    },
    reply,
  } as unknown as ChatInputCommandInteraction;

  await status.execute(interaction);
  return { setPresence, reply };
}

describe("/status 的身分檢查", () => {
  beforeEach(() => {
    config.ownerUserId = "owner";
  });

  it("擁有者可以改狀態", async () => {
    const { setPresence } = await runAs("owner");
    expect(setPresence).toHaveBeenCalledOnce();
  });

  it("不是擁有者就擋下來，不會動到狀態", async () => {
    const { setPresence, reply } = await runAs("someone-else");
    expect(setPresence).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledOnce();
  });

  it("沒設定擁有者時一律擋下來，不會變成誰都能用", async () => {
    config.ownerUserId = undefined;
    const { setPresence } = await runAs("owner");
    expect(setPresence).not.toHaveBeenCalled();
  });
});
