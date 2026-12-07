import { MessageFlags, type ChatInputCommandInteraction, type Message } from "discord.js";
import { panelFingerprint, renderPanel, type PanelState } from "../shared/nowPlayingPanel";
import type { MusicServiceRegistry } from "./MusicServiceRegistry";

/** How often the progress bar moves while a song plays. Well inside Discord's edit rate limit. */
export const PANEL_TICK_MS = 10_000;
/** Bursts of changes (a playlist being queued) collapse into one edit. */
const PANEL_DEBOUNCE_MS = 400;

interface Panel {
  message: Message;
  unsubscribe: () => void;
  ticker: ReturnType<typeof setInterval>;
  debounce: ReturnType<typeof setTimeout> | null;
  lastFingerprint: string;
}

/**
 * Keeps one live now-playing message per guild. It re-renders whenever the
 * guild's music changes and every {@link PANEL_TICK_MS} for the progress bar;
 * posting a new panel deletes the old one, and leaving voice freezes it.
 */
export class NowPlayingPanelService {
  private readonly panels = new Map<string, Panel>();

  constructor(private readonly registry: MusicServiceRegistry) {}

  /** Answers `interaction` with a fresh panel, replacing the guild's old one. */
  async show(interaction: ChatInputCommandInteraction): Promise<void> {
    const guildId = interaction.guildId!;
    const music = this.registry.forGuild(guildId);
    if (!music.getVoiceChannelId()) {
      await interaction.reply({
        content: "📭 Nothing is playing right now. Start something with `/p`.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const payload = renderPanel(music);
    const response = await interaction.reply({ ...payload, withResponse: true });
    const message = response.resource?.message;
    if (!message) return;

    const old = this.panels.get(guildId);
    this.detach(guildId);
    if (old) await old.message.delete().catch(() => {});

    const panel: Panel = {
      message,
      unsubscribe: music.onChange(() => this.scheduleRender(guildId)),
      ticker: setInterval(() => this.render(guildId), PANEL_TICK_MS),
      debounce: null,
      lastFingerprint: panelFingerprint(payload),
    };
    this.panels.set(guildId, panel);
  }

  /** True when `messageId` is the guild's live panel. */
  isPanel(guildId: string, messageId: string): boolean {
    return this.panels.get(guildId)?.message.id === messageId;
  }

  /** Re-renders the guild's panel right away (after a button press). */
  async refresh(guildId: string): Promise<void> {
    const panel = this.panels.get(guildId);
    if (panel?.debounce) clearTimeout(panel.debounce);
    if (panel) panel.debounce = null;
    await this.render(guildId);
  }

  /** Stops updating every panel (used on shutdown). */
  clear(): void {
    for (const guildId of [...this.panels.keys()]) this.detach(guildId);
  }

  private scheduleRender(guildId: string): void {
    const panel = this.panels.get(guildId);
    if (!panel || panel.debounce) return;
    panel.debounce = setTimeout(() => {
      panel.debounce = null;
      void this.render(guildId);
    }, PANEL_DEBOUNCE_MS);
  }

  private async render(guildId: string): Promise<void> {
    const panel = this.panels.get(guildId);
    if (!panel) return;

    const music = this.registry.forGuild(guildId);
    const state: PanelState = music.getVoiceChannelId() ? "active" : "ended";
    const payload = renderPanel(music, state);
    // Left voice: freeze the panel as it is now and stop following.
    if (state === "ended") this.detach(guildId);

    const fingerprint = panelFingerprint(payload);
    if (fingerprint === panel.lastFingerprint) return;
    panel.lastFingerprint = fingerprint;

    try {
      await panel.message.edit(payload);
    } catch (error) {
      // Deleted by someone, or the channel is gone: nothing left to update.
      console.warn(`⚠️ Now-playing panel in guild ${guildId} can't be updated — dropping it:`, error);
      this.detach(guildId);
    }
  }

  private detach(guildId: string): void {
    const panel = this.panels.get(guildId);
    if (!panel) return;
    panel.unsubscribe();
    clearInterval(panel.ticker);
    if (panel.debounce) clearTimeout(panel.debounce);
    this.panels.delete(guildId);
  }
}
