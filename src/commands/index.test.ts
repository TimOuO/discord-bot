import { describe, it, expect } from "vitest";
import { isLoadableModule } from "./index";

describe("isLoadableModule", () => {
  it.each(["ping.ts", "ping.js"])("載入指令檔 %s", (file) => {
    expect(isLoadableModule(file)).toBe(true);
  });

  it.each(["index.ts", "ping.d.ts", "ping.js.map", "status.test.ts", "status.test.js"])(
    "略過不是指令的檔案 %s",
    (file) => {
      expect(isLoadableModule(file)).toBe(false);
    }
  );
});
