import { describe, expect, test } from "bun:test";
import {
  formatBulletedList,
  formatDuration,
  parseSeekPosition,
} from "../src/shared/format";

describe("parseSeekPosition", () => {
  test.each([
    ["90", 90],
    ["0", 0],
    ["1:30", 90],
    ["01:05", 65],
    ["1:02:03", 3723],
    [" 2:00 ", 120],
  ])("%p → %p", (input, expected) => {
    expect(parseSeekPosition(input)).toBe(expected);
  });

  test.each(["", "abc", "1:ab", "1:75", "1:2:3:4", "-5", "1.5", ":30", "1:"])(
    "rejects %p",
    (input) => {
      expect(parseSeekPosition(input)).toBe(-1);
    },
  );
});

describe("formatDuration", () => {
  test.each([
    [0, "0:00"],
    [5, "0:05"],
    [65, "1:05"],
    [3600, "1:00:00"],
    [3723, "1:02:03"],
    [59.9, "0:59"],
  ])("%p → %p", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe("formatBulletedList", () => {
  test("bullets each item", () => {
    expect(formatBulletedList(["a", "b"])).toBe("• a\n• b");
  });

  test("caps the number of items", () => {
    const list = formatBulletedList(["a", "b", "c"], 2);
    expect(list).toBe("• a\n• b\n• ...and 1 more");
  });

  test("never exceeds Discord's 1024-char field limit", () => {
    const items = Array.from({ length: 20 }, () => "x".repeat(100));
    expect(formatBulletedList(items).length).toBeLessThanOrEqual(1024);
  });
});
