import "./shared/logging";
import { config } from "./config";
import { Bot } from "./bot/Bot";
import { CommandRegistry } from "./bot/CommandRegistry";
import { InteractionRouter } from "./bot/InteractionRouter";
import type { SlashCommand } from "./core/SlashCommand";

// Services (dependencies)
import { MusicServiceRegistry } from "./services/MusicServiceRegistry";
import { PlayableTrackResolver } from "./services/PlayableTrackResolver";
import { YouTubeSourceStrategy } from "./services/sources/YouTubeSourceStrategy";
import { YtdlpService } from "./services/YtdlpService";
import { VoiceGuard } from "./services/VoiceGuard";
import { WalkService } from "./services/WalkService";
import { DisconnectService } from "./services/DisconnectService";
import { AutoLeaveService } from "./services/AutoLeaveService";
import { NowPlayingPanelService } from "./services/NowPlayingPanelService";
import { ClipExtractor } from "./services/ClipExtractor";
import { JoinSoundStore } from "./services/JoinSoundStore";
import { JoinSoundService } from "./services/JoinSoundService";
import { QuizService } from "./services/QuizService";
import { SpeechService } from "./services/SpeechService";
import { VoicevoxClient } from "./services/VoicevoxClient";
import { LeylaClient } from "./services/LeylaClient";
import { TrialService } from "./services/TrialService";
import { BombService } from "./services/BombService";
import { cleanupStaleTempFiles } from "./services/MusicService";

// Commands
import { BombaCommand } from "./commands/BombaCommand";
import { HaberCommand } from "./commands/HaberCommand";
import { MahkemeCommand } from "./commands/MahkemeCommand";
import { PlayCommand } from "./commands/PlayCommand";
import { PlaylistSearchCommand } from "./commands/PlaylistSearchCommand";
import { SkipCommand } from "./commands/SkipCommand";
import { StopCommand } from "./commands/StopCommand";
import { SeekCommand } from "./commands/SeekCommand";
import { QueueCommand } from "./commands/QueueCommand";
import { RadioCommand } from "./commands/RadioCommand";
import { KufurCommand } from "./commands/KufurCommand";
import { CleanCommand } from "./commands/CleanCommand";
import { SayCommand } from "./commands/SayCommand";
import { BamCommand } from "./commands/BamCommand";
import { BamBamCommand } from "./commands/BamBamCommand";
import { TakeWalkCommand } from "./commands/TakeWalkCommand";
import { LotteryCommand } from "./commands/LotteryCommand";
import { PermsCommand } from "./commands/PermsCommand";
import { HelpCommand } from "./commands/HelpCommand";
import { PauseCommand } from "./commands/PauseCommand";
import { ResumeCommand } from "./commands/ResumeCommand";
import { ShuffleCommand } from "./commands/ShuffleCommand";
import { RemoveCommand } from "./commands/RemoveCommand";
import { LoopCommand } from "./commands/LoopCommand";
import { NowPlayingCommand } from "./commands/NowPlayingCommand";
import { FilterCommand } from "./commands/FilterCommand";
import { JoinSoundCommand } from "./commands/JoinSoundCommand";
import { QuizCommand } from "./commands/QuizCommand";

// Interaction handlers
import { MusicSearchSelectHandler } from "./interactions/MusicSearchSelectHandler";
import { QueueJumpSelectHandler } from "./interactions/QueueJumpSelectHandler";
import { TakeWalkUserSelectHandler } from "./interactions/TakeWalkUserSelectHandler";
import { TakeWalkModalHandler } from "./interactions/TakeWalkModalHandler";
import { NowPlayingButtonHandler } from "./interactions/NowPlayingButtonHandler";
import { NowPlayingFilterSelectHandler } from "./interactions/NowPlayingFilterSelectHandler";
import { QuizAnswerButtonHandler } from "./interactions/QuizAnswerButtonHandler";
import { TrialVoteButtonHandler } from "./interactions/TrialVoteButtonHandler";
import { BombButtonHandler } from "./interactions/BombButtonHandler";

process.on("warning", (warning) => {
  if (warning.name === "TimeoutNegativeWarning") return;
  console.warn(warning);
});

// Last-resort safety net: log instead of crashing, so one bad interaction
// can't take down playback in every guild.
process.on("unhandledRejection", (reason) => {
  console.error("❌ Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("❌ Uncaught exception:", error);
});

// ── Composition root ────────────────────────────────────────────────────────
// Everything is wired here by hand: no DI container, no module-level singletons.
// Dependencies flow inward via constructors.

const ytdlpService = new YtdlpService();
ytdlpService.startAutoUpdate();
ytdlpService.checkCookieSetup();
const playableResolver = new PlayableTrackResolver([
  new YouTubeSourceStrategy(ytdlpService),
]);
const musicRegistry = new MusicServiceRegistry(playableResolver, ytdlpService);
const voiceGuard = new VoiceGuard();
const walkService = new WalkService();
const disconnectService = new DisconnectService();
const panelService = new NowPlayingPanelService(musicRegistry);
const clipExtractor = new ClipExtractor(ytdlpService);
const joinSoundStore = new JoinSoundStore(config.dataDir);
const joinSoundService = new JoinSoundService(joinSoundStore, musicRegistry);
const quizService = new QuizService(musicRegistry, ytdlpService, clipExtractor);
const voicevox = config.voicevoxUrl ? new VoicevoxClient(config.voicevoxUrl) : null;
const leyla = config.leylaUrl ? new LeylaClient(config.leylaUrl) : null;
const speechService = new SpeechService(musicRegistry, config.piperDir, voicevox, leyla);
const trialService = new TrialService(musicRegistry, speechService, walkService);
const bombService = new BombService(musicRegistry, speechService);

const commands: SlashCommand[] = [
  new PlayCommand(voiceGuard),
  new PlaylistSearchCommand(voiceGuard),
  new SkipCommand(voiceGuard),
  new StopCommand(voiceGuard),
  new SeekCommand(voiceGuard),
  new PauseCommand(voiceGuard),
  new ResumeCommand(voiceGuard),
  new ShuffleCommand(voiceGuard),
  new RemoveCommand(voiceGuard),
  new LoopCommand(voiceGuard),
  new FilterCommand(voiceGuard),
  new QueueCommand(),
  new NowPlayingCommand(panelService),
  new RadioCommand(voiceGuard),
  new KufurCommand(),
  new CleanCommand(),
  new SayCommand(speechService),
  new BamCommand(voiceGuard, disconnectService),
  new BamBamCommand(voiceGuard, disconnectService),
  new TakeWalkCommand(voiceGuard, walkService),
  new LotteryCommand(),
  new JoinSoundCommand(joinSoundStore, joinSoundService, clipExtractor, ytdlpService),
  new QuizCommand(voiceGuard, quizService),
  new HaberCommand(speechService),
  new MahkemeCommand(voiceGuard, trialService),
  new BombaCommand(voiceGuard, bombService),
  new PermsCommand(walkService),
  new HelpCommand(),
];

const commandRegistry = new CommandRegistry(commands, voiceGuard, musicRegistry);

const interactionRouter = new InteractionRouter({
  button: [
    new NowPlayingButtonHandler(musicRegistry, panelService, voiceGuard),
    new QuizAnswerButtonHandler(quizService),
    new TrialVoteButtonHandler(trialService),
    new BombButtonHandler(bombService),
  ],
  stringSelect: [
    new MusicSearchSelectHandler(musicRegistry, voiceGuard),
    new QueueJumpSelectHandler(musicRegistry),
    new NowPlayingFilterSelectHandler(musicRegistry, panelService, voiceGuard),
  ],
  userSelect: [new TakeWalkUserSelectHandler(walkService)],
  modal: [new TakeWalkModalHandler(musicRegistry, walkService)],
});

const autoLeave = new AutoLeaveService(musicRegistry);
const bot = new Bot(config, commandRegistry, interactionRouter, [autoLeave, joinSoundService]);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`🛑 ${signal} received — shutting down`);

  // Kills yt-dlp/ffmpeg, deletes prefetch files, and leaves voice everywhere.
  autoLeave.clear();
  panelService.clear();
  musicRegistry.disconnectAll();
  ytdlpService.stopAutoUpdate();
  await bot.stop().catch((error) => console.error("❌ Error during shutdown:", error));
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await cleanupStaleTempFiles();
try {
  await bot.start();
} catch (error) {
  // e.g. an invalid DISCORD_TOKEN: fail loudly with a non-zero exit instead of
  // letting the unhandled-error safety net above swallow it.
  console.error("❌ Failed to start the bot:", error);
  process.exit(1);
}
