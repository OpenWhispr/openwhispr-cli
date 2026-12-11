import type { Command } from "commander";
import { buildDictationControlCommand } from "./shared.js";

export function dictationStartCommand(): Command {
  return buildDictationControlCommand("start", "Start live dictation recording", "Started");
}
