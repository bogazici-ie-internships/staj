// Teslim kurtarma + Devlet katkısı (3308): a restored draft always gives the step a complete set of form strings,
// whether the draft predates the step (no `refund`) or holds something unexpected.
import { describe, expect, it } from "vitest";
import { EMPTY_REFUND } from "../../src/lib/submission/contract";
import { restoreRefund } from "../../src/lib/submission/draft";
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };

describe("restoreRefund", () => {
  it("an older draft without refund details restores empty fields", () => {
    expect(restoreRefund(undefined)).toEqual(EMPTY_REFUND);
    expect(restoreRefund(null)).toEqual(EMPTY_REFUND);
    expect(restoreRefund("x")).toEqual(EMPTY_REFUND);
  });
  it("keeps the typed strings, empties anything else and drops unknown keys", () => {
    expect(restoreRefund(SAMPLE.refund)).toEqual({ ...SAMPLE.refund, idType: "tc" });
    const r = restoreRefund({ ...SAMPLE.refund, staff: 42, pay: null, extra: "y" });
    expect(r).toEqual({ ...SAMPLE.refund, staff: "", pay: "", idType: "tc" });
    expect(Object.keys(r)).toEqual(Object.keys(EMPTY_REFUND));
  });
  it("keeps the nationality chosen; a draft from before the choice (or any other value) restores as T.C.", () => {
    expect(restoreRefund({ ...SAMPLE.refund, idType: "ykn", tc: SAMPLE.refundYknNoCheck })).toEqual({ ...SAMPLE.refund, idType: "ykn", tc: SAMPLE.refundYknNoCheck });
    for (const v of [undefined, "", "tc", "YKN", 1, null]) expect(restoreRefund({ ...SAMPLE.refund, idType: v }).idType).toBe("tc");
  });
});
