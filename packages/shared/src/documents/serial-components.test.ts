import { describe, expect, it } from "vitest";
import { splitSerialComponents } from "./serial-components";

describe("splitSerialComponents", () => {
  it("splits a kit serial typed on one line into its parts", () => {
    expect(
      splitSerialComponents(
        "Motor : LFP1Z3501005889 Remote: P11ZI010026 Battery: LT02Z37A000113",
      ),
    ).toEqual([
      "Motor: LFP1Z3501005889",
      "Remote: P11ZI010026",
      "Battery: LT02Z37A000113",
    ]);
  });

  it("keeps plain serials unchanged", () => {
    expect(splitSerialComponents("LFP1Z3501005889")).toEqual(["LFP1Z3501005889"]);
    expect(splitSerialComponents("SN: ABC123")).toEqual(["SN: ABC123"]);
  });

  it("returns nothing for blank input", () => {
    expect(splitSerialComponents("   ")).toEqual([]);
  });
});
