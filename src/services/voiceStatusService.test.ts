import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { REST } from "discord.js";

vi.mock("../config", () => ({
  config: {
    voiceStatusChannels: new Map([
      ["good", "cat"],
      ["flaky", "cat"],
      ["typo", "no-such-pool"],
    ]),
  },
}));

import { rotateVoiceStatuses } from "./voiceStatusService";

describe("語音頻道狀態輪替", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("只重試今天還沒成功的頻道，換日之後全部重來", async () => {
    const put = vi.fn(async (_route: string) => undefined as unknown);
    const rest = { put } as unknown as REST;
    const channelsCalled = () => put.mock.calls.map(([route]) => route.split("/")[2]);

    vi.setSystemTime(new Date("2026-12-01T04:00:00Z"));
    put.mockImplementation(async (route) => {
      if (route.includes("flaky")) throw new Error("503");
      return undefined;
    });
    await rotateVoiceStatuses(rest);
    expect(channelsCalled()).toEqual(["good", "flaky"]);

    put.mockReset().mockResolvedValue(undefined);
    await rotateVoiceStatuses(rest);
    expect(channelsCalled()).toEqual(["flaky"]);

    put.mockClear();
    await rotateVoiceStatuses(rest);
    expect(put).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-12-02T04:00:00Z"));
    await rotateVoiceStatuses(rest);
    expect(channelsCalled()).toEqual(["good", "flaky"]);
  });
});
