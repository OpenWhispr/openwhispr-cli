import { Command } from "commander";
import { printJson, printText, shouldPrintJson } from "../../lib/output.js";
import {
  assertDictationFormat,
  selectDictationBackend,
  type DictationFormatOpts,
} from "./shared.js";

export function dictationStatusCommand(): Command {
  return new Command("status")
    .description("Show live desktop dictation status")
    .option("--format <fmt>", "Output format: text|json")
    .action(async (opts: DictationFormatOpts, cmd: Command) => {
      assertDictationFormat(opts.format);
      const backend = await selectDictationBackend(cmd);
      const status = await backend.getDictationStatus();
      if (shouldPrintJson(opts.format)) {
        printJson(status);
      } else {
        printText(`Dictation: ${status.state}`);
      }
    });
}
