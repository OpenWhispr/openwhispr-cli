import { Command } from "commander";
import type { ShortcutMode } from "../../backends/types.js";
import { userError } from "../../lib/errors.js";
import { printJson, printText, shouldPrintJson } from "../../lib/output.js";
import {
  assertDictationFormat,
  selectDictationBackend,
  type DictationFormatOpts,
} from "./shared.js";

type ToggleModeOption = "dictation" | ShortcutMode;

interface ToggleOpts extends DictationFormatOpts {
  mode: string;
}

function resolveToggleMode(mode: string): ToggleModeOption {
  if (
    mode === "dictation" ||
    mode === "voice-agent" ||
    mode === "translation" ||
    mode === "meeting"
  ) {
    return mode;
  }
  throw userError(
    `Invalid --mode value: ${mode}. Expected dictation, voice-agent, translation, or meeting.`
  );
}

export function dictationToggleCommand(): Command {
  return new Command("toggle")
    .description("Toggle live dictation or a desktop shortcut mode")
    .option(
      "--mode <mode>",
      "Mode to toggle: dictation|voice-agent|translation|meeting",
      "dictation"
    )
    .option("--format <fmt>", "Output format: text|json")
    .action(async (opts: ToggleOpts, cmd: Command) => {
      const mode = resolveToggleMode(opts.mode);
      assertDictationFormat(opts.format);
      const backend = await selectDictationBackend(cmd);

      if (mode === "dictation") {
        const result = await backend.controlDictation("toggle");
        if (shouldPrintJson(opts.format)) {
          printJson(result);
        } else {
          printText(`Toggled dictation (${result.state})`);
        }
        return;
      }

      const result = await backend.toggleMode(mode);
      if (shouldPrintJson(opts.format)) {
        printJson(result);
      } else {
        printText(`Toggled ${result.target}`);
      }
    });
}
