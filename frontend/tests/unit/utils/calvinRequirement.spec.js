import { describe, it, expect } from "vitest";
import { describeRequirement, lowerBound } from "@/utils/calvinRequirement";

describe("describeRequirement", () => {
  it.each([
    [">=0.1.0-rc.4", "Needs Calvin 0.1.0-rc.4 or later."],
    [">=0.2.0, <0.4.0", "Needs Calvin 0.2.0 or later, before 0.4.0."],
    ["<0.4.0", "Needs a Calvin older than 0.4.0."],
    ["~=0.1", "This plugin's version requirement can't be read."],
    [4, "This plugin's version requirement can't be read."],
  ])("%s", (requires, sentence) => {
    expect(describeRequirement(requires)).toBe(sentence);
  });

  it("names the lower bound", () => {
    expect(lowerBound(">=0.2.0, <0.4.0")).toBe("0.2.0");
    expect(lowerBound("<0.4.0")).toBe("");
  });
});
