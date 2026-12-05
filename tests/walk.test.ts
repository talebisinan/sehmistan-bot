import { describe, expect, test } from "bun:test";
import { WalkService } from "../src/services/WalkService";
import { TAKE_A_WALK_MAX_STEPS } from "../src/shared/constants";

const walk = new WalkService();

describe("WalkService.clampSteps", () => {
  test.each([
    ["5", 5],
    ["1", 1],
    ["0", 1],
    ["-3", 1],
    ["abc", 1],
    ["999", TAKE_A_WALK_MAX_STEPS],
  ])("%p → %p", (input, expected) => {
    expect(walk.clampSteps(input)).toBe(expected);
  });
});

describe("WalkService.parseCustomId", () => {
  test("parses the select-menu form", () => {
    expect(walk.parseCustomId("takeawalk:111:222:select:ask")).toEqual({
      invokerId: "111",
      channelId: "222",
      targetId: undefined,
      steps: undefined,
    });
  });

  test("parses the modal form with a target", () => {
    expect(walk.parseCustomId("takeawalk:111:222:333")).toEqual({
      invokerId: "111",
      channelId: "222",
      targetId: "333",
      steps: undefined,
    });
  });

  test("clamps baked-in steps", () => {
    expect(walk.parseCustomId("takeawalk:1:2:select:50")?.steps).toBe(TAKE_A_WALK_MAX_STEPS);
  });

  test.each(["music-search", "takeawalk", "takeawalk:1", "other:1:2"])("rejects %p", (id) => {
    expect(walk.parseCustomId(id)).toBeNull();
  });
});
