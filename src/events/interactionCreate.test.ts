import { describe, it, expect, vi, afterEach } from "vitest";
import registerInteractionCreate from "./interactionCreate";
import type { ExtendedClient } from "../structures/ExtendedClient";
import { UNEXPECTED_ERROR_MESSAGE } from "../utils/errors";

type Listener = (interaction: unknown) => Promise<void>;

function getListener(): Listener {
  let listener: Listener | undefined;
  const client = { on: (_event: string, fn: Listener) => (listener = fn) };
  registerInteractionCreate(client as unknown as ExtendedClient);
  return listener!;
}

// shop_page 這顆按鈕的處理函式自己沒有 try/catch，錯誤會一路丟到 interactionCreate
function brokenButton(deferred: boolean) {
  return {
    customId: "shop_page:owner:0",
    user: { id: "owner" },
    deferred,
    replied: false,
    isAutocomplete: () => false,
    isButton: () => true,
    deferUpdate: vi.fn().mockRejectedValue(new Error("secret /home/ubuntu/path")),
    reply: vi.fn().mockResolvedValue(undefined),
    followUp: vi.fn().mockResolvedValue(undefined),
  };
}

describe("按鈕處理失敗", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("還沒回應過就用 reply 告訴玩家，而且不外洩原始錯誤", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const interaction = brokenButton(false);

    await getListener()(interaction);

    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: UNEXPECTED_ERROR_MESSAGE })
    );
    expect(interaction.followUp).not.toHaveBeenCalled();
  });

  it("已經 defer 過就用 followUp，不然 Discord 會拒收", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const interaction = brokenButton(true);

    await getListener()(interaction);

    expect(interaction.followUp).toHaveBeenCalledOnce();
    expect(interaction.reply).not.toHaveBeenCalled();
  });
});
