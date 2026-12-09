import type { ChatInputCommandInteraction, SlashCommandStringOption } from "discord.js";
import { AUDIO_FILTER_NAMES, AUDIO_FILTERS, isAudioFilter, type AudioFilter } from "./audioFilters";

/** The optional `filter` option on the commands that queue music. */
export function filterOption(option: SlashCommandStringOption): SlashCommandStringOption {
  return option
    .setName("filter")
    .setDescription("Audio effect for just this (leave empty for normal)")
    .setRequired(false)
    .addChoices(...AUDIO_FILTER_NAMES.map((name) => ({ name: AUDIO_FILTERS[name].label, value: name })));
}

export function getFilterOption(interaction: ChatInputCommandInteraction): AudioFilter | undefined {
  const value = interaction.options.getString("filter");
  return value && isAudioFilter(value) ? value : undefined;
}
