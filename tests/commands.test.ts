import { expect, test } from "bun:test";
import { readdirSync } from "fs";
import { join } from "path";
import type { ChatInputCommandInteraction, GuildMember } from "discord.js";
import { HelpCommand } from "../src/commands/HelpCommand";
import type { CommandContext, SlashCommand } from "../src/core/SlashCommand";

/**
 * Builds every command's registration JSON, which runs discord.js's builder
 * validation (name format, description length, option limits), so a bad
 * definition fails here instead of at registration with Discord.
 */
const commandsDir = join(import.meta.dir, "../src/commands");

async function loadCommands(): Promise<SlashCommand[]> {
  const commands: SlashCommand[] = [];
  for (const file of readdirSync(commandsDir)) {
    const module = (await import(join(commandsDir, file))) as Record<string, unknown>;
    for (const exported of Object.values(module)) {
      if (typeof exported !== "function") continue;
      // Abstract bases (DisconnectCommand) have a protected constructor and no `data`.
      const Ctor = exported as new (...args: unknown[]) => Partial<SlashCommand>;
      const instance = new Ctor({}, {});
      if (instance.data && instance.execute) commands.push(instance as SlashCommand);
    }
  }
  return commands;
}

test("every command definition is valid and uniquely named", async () => {
  const commands = await loadCommands();
  expect(commands.length).toBeGreaterThanOrEqual(20);

  const names = commands.map((command) => command.data.toJSON().name);
  expect(new Set(names).size).toBe(names.length);
});

test("/help fits Discord's limits and lists the games", async () => {
  let embed: { fields: Array<{ value: string }> } | undefined;
  const interaction = {
    reply: async ({ embeds }: { embeds: Array<{ toJSON(): never }> }) => void (embed = embeds[0]!.toJSON()),
  } as unknown as ChatInputCommandInteraction;
  await new HelpCommand().execute({ interaction, member: {} as GuildMember } as CommandContext);
  const text = embed!.fields.map((field) => field.value).join("\n");
  for (const name of ["/mahkeme", "/bomba"]) expect(text).toContain(name);
});
