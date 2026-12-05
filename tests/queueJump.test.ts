import { describe, expect, test } from "bun:test";
import { buildQueueJumpRow } from "../src/shared/queueJump";
import { progressBar } from "../src/shared/format";

const track = (id: string, title = id) => ({
  url: `https://www.youtube.com/watch?v=${id}`,
  title,
});

function optionsOf(row: ReturnType<typeof buildQueueJumpRow>) {
  const json = row!.toJSON() as unknown as {
    components: Array<{ options: Array<{ label: string; value: string }> }>;
  };
  return json.components[0]!.options;
}

describe("buildQueueJumpRow", () => {
  test("null for an empty queue", () => {
    expect(buildQueueJumpRow([])).toBeNull();
  });

  test("skips duplicate songs but keeps real positions", () => {
    const options = optionsOf(buildQueueJumpRow([track("a"), track("b"), track("a"), track("c")]));
    expect(options.map((o) => o.label)).toEqual(["1. a", "2. b", "4. c"]);
    expect(new Set(options.map((o) => o.value)).size).toBe(options.length);
  });

  test("caps at Discord's 25 options", () => {
    const tracks = Array.from({ length: 40 }, (_, i) => track(`t${i}`));
    expect(optionsOf(buildQueueJumpRow(tracks))).toHaveLength(25);
  });

  test("truncates labels to 100 chars", () => {
    const options = optionsOf(buildQueueJumpRow([track("x", "y".repeat(200))]));
    expect(options[0]!.label.length).toBe(100);
  });
});

describe("progressBar", () => {
  const knobIndex = (bar: string) => [...bar].indexOf("🔘");

  test("start, middle and end", () => {
    expect(knobIndex(progressBar(0, 100))).toBe(0);
    expect(knobIndex(progressBar(50, 100))).toBe(6);
    expect(knobIndex(progressBar(100, 100))).toBe(11);
  });

  test("always the requested width", () => {
    for (const position of [0, 33, 99, 150, -5]) {
      expect([...progressBar(position, 100, 12)]).toHaveLength(12);
    }
  });

  test("unknown duration keeps the knob at the start", () => {
    expect(knobIndex(progressBar(42, 0))).toBe(0);
  });
});
