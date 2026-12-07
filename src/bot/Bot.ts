import {
  ActivityType,
  Client,
  GatewayIntentBits,
  REST,
  Routes,
} from "discord.js";
import type { Interaction, VoiceState } from "discord.js";
import type { Config } from "../config";
import { replyWithError } from "../shared/replies";
import type { CommandRegistry } from "./CommandRegistry";
import type { InteractionRouter } from "./InteractionRouter";

/** Anything that reacts to members joining, leaving or moving between voice channels. */
export interface VoiceStateListener {
  handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState): void;
}

/**
 * Owns the Discord {@link Client}: wires gateway events to the command registry
 * and interaction router, registers guild slash commands, and logs in.
 */
export class Bot {
  private readonly client: Client;

  constructor(
    private readonly config: Config,
    private readonly commands: CommandRegistry,
    private readonly router: InteractionRouter,
    private readonly voiceListeners: VoiceStateListener[],
  ) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages,
      ],
    });

    this.registerEventHandlers();
  }

  /** Registers slash commands with Discord, then connects the gateway. */
  async start(): Promise<void> {
    await this.registerCommands();
    await this.client.login(this.config.token);
  }

  /** Closes the gateway connection. */
  async stop(): Promise<void> {
    await this.client.destroy();
  }

  private registerEventHandlers(): void {
    this.client.once("clientReady", () => {
      console.log(`✅ Logged in as ${this.client.user?.tag}`);

      this.client.user?.setPresence({
        activities: [{ name: "/help", type: ActivityType.Listening }],
        status: "online",
      });

      for (const guild of this.client.guilds.cache.values()) {
        console.log(`📍 Connected to guild: ${guild.name} (${guild.id})`);
      }
    });

    // Without an "error" listener an emitted client error would be thrown.
    this.client.on("error", (error) => console.error("❌ Discord client error:", error));
    this.client.on("warn", (message) => console.warn("⚠️ Discord client warning:", message));

    this.client.on("interactionCreate", (interaction) => this.handleInteraction(interaction));

    this.client.on("voiceStateUpdate", (oldState, newState) =>
      this.voiceListeners.forEach((listener) => listener.handleVoiceStateUpdate(oldState, newState)),
    );
  }

  /** Routes one interaction; any error is reported to the user, never thrown. */
  private async handleInteraction(interaction: Interaction): Promise<void> {
    try {
      if (interaction.isChatInputCommand()) {
        await this.commands.dispatch(interaction);
      } else if (interaction.isButton()) {
        await this.router.routeButton(interaction);
      } else if (interaction.isStringSelectMenu()) {
        await this.router.routeStringSelect(interaction);
      } else if (interaction.isUserSelectMenu()) {
        await this.router.routeUserSelect(interaction);
      } else if (interaction.isModalSubmit()) {
        await this.router.routeModal(interaction);
      }
    } catch (error) {
      if (
        interaction.isChatInputCommand() ||
        interaction.isMessageComponent() ||
        interaction.isModalSubmit()
      ) {
        const label = interaction.isChatInputCommand()
          ? `/${interaction.commandName}`
          : interaction.customId;
        await replyWithError(interaction, error, `Interaction error (${label})`);
      } else {
        console.error("Interaction error:", error);
      }
    }
  }

  private async registerCommands(): Promise<void> {
    const rest = new REST().setToken(this.config.token);
    const body = this.commands.toJSON();

    console.log("🔄 Registering slash commands...");

    for (const guildId of this.config.guildIds) {
      try {
        await rest.put(
          Routes.applicationGuildCommands(this.config.clientId, guildId),
          { body },
        );
        console.log(`✅ Slash commands registered for guild ${guildId}`);
      } catch (error) {
        // One bad guild ID (or the bot not being in that guild) shouldn't block the rest.
        console.error(`❌ Failed to register commands for guild ${guildId}:`, error);
      }
    }
  }
}
