import type { Command } from "commander";
import { buildDictationControlCommand } from "./shared.js";

export function dictationStopCommand(): Command {
  return buildDictationControlCommand(
    "stop",
    "Stop live dictation recording and transcribe",
    "Stopped"
  );
}
