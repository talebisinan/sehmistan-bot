import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { MessageFlags } from "discord.js";
import { replyWithError, type RepliableInteraction } from "../src/shared/replies";

function fakeInteraction(state: { deferred?: boolean; replied?: boolean; editFails?: boolean }) {
  const interaction = {
    deferred: state.deferred ?? false,
    replied: state.replied ?? false,
    reply: mock(async () => {}),
    editReply: mock(async () => {
      if (state.editFails) throw new Error("Unknown Message");
    }),
    followUp: mock(async () => {}),
  };
  return interaction;
}

const asInteraction = (fake: ReturnType<typeof fakeInteraction>) =>
  fake as unknown as RepliableInteraction;

describe("replyWithError", () => {
  beforeEach(() => {
    spyOn(console, "error").mockImplementation(() => {});
  });

  test("replies ephemerally to a fresh interaction", async () => {
    const fake = fakeInteraction({});
    await replyWithError(asInteraction(fake), new Error("boom"), "test");
    expect(fake.reply).toHaveBeenCalledWith({
      content: "❌ Error: boom",
      flags: MessageFlags.Ephemeral,
    });
    expect(fake.editReply).not.toHaveBeenCalled();
  });

  test("edits a deferred response", async () => {
    const fake = fakeInteraction({ deferred: true });
    await replyWithError(asInteraction(fake), new Error("boom"), "test");
    expect(fake.editReply).toHaveBeenCalledWith({ content: "❌ Error: boom", components: [] });
    expect(fake.reply).not.toHaveBeenCalled();
  });

  test("edits an already-sent reply instead of replying twice", async () => {
    const fake = fakeInteraction({ replied: true });
    await replyWithError(asInteraction(fake), "weird", "test");
    expect(fake.editReply).toHaveBeenCalledWith({
      content: "❌ Error: Unknown error",
      components: [],
    });
    expect(fake.reply).not.toHaveBeenCalled();
  });

  test("falls back to a follow-up when the response can't be edited", async () => {
    const fake = fakeInteraction({ replied: true, editFails: true });
    await replyWithError(asInteraction(fake), new Error("boom"), "test");
    expect(fake.followUp).toHaveBeenCalledWith({
      content: "❌ Error: boom",
      flags: MessageFlags.Ephemeral,
    });
  });

  test("never throws, even if reporting fails", async () => {
    const fake = fakeInteraction({});
    fake.reply.mockImplementation(async () => {
      throw new Error("token expired");
    });
    await expect(
      replyWithError(asInteraction(fake), new Error("boom"), "test"),
    ).resolves.toBeUndefined();
  });
});
