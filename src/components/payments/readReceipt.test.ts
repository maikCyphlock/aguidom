import { describe, expect, it } from "vitest";
import { agree } from "./readReceipt";

describe("agree", () => {
  it("acepta un dato cuando dos lecturas coinciden", () => {
    expect(agree([{ amount: 7680, reference: "123456" }, { amount: 7080, reference: "123456" }, { amount: 7680 }]))
      .toMatchObject({ amount: 7680, reference: "123456" });
  });
  it("no da por bueno lo que se leyó una sola vez", () => {
    expect(agree([{ amount: 7680 }, { amount: 7080 }, {}]).amount).toBeUndefined();
  });
});
