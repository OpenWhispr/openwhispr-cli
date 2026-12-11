import type { Command } from "commander";
import { buildDictationControlCommand } from "./shared.js";

export function dictationCancelCommand(): Command {
  return buildDictationControlCommand(
    "cancel",
    "Cancel active dictation recording without transcribing",
    "Canceled"
  );
}
