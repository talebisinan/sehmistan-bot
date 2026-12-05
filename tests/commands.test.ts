import { expect, test } from "bun:test";
import { readdirSync } from "fs";
import { join } from "path";
import type { SlashCommand } from "../src/core/SlashCommand";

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
