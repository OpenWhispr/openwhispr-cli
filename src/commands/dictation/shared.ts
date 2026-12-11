import { Command } from "commander";
import { selectBackend } from "../../backends/selector.js";
import type { Backend, DictationAction } from "../../backends/types.js";
import { userError } from "../../lib/errors.js";
import { getGlobalSelectorOpts } from "../../lib/global-opts.js";
import { printJson, printText, shouldPrintJson } from "../../lib/output.js";

export interface DictationFormatOpts {
  format?: string;
}

export function assertDictationFormat(explicit: string | undefined): void {
  if (explicit === undefined || explicit === "text" || explicit === "json") return;
  throw userError(`Invalid --format value: ${explicit}. Expected text or json.`);
}

export function selectDictationBackend(cmd: Command): Promise<Backend> {
  return selectBackend({ ...getGlobalSelectorOpts(cmd), localOnly: true });
}

export function buildDictationControlCommand(
  action: Exclude<DictationAction, "toggle">,
  description: string,
  pastTenseLabel: string
): Command {
  return new Command(action)
    .description(description)
    .option("--format <fmt>", "Output format: text|json")
    .action(async (opts: DictationFormatOpts, cmd: Command) => {
      assertDictationFormat(opts.format);
      const backend = await selectDictationBackend(cmd);
      const result = await backend.controlDictation(action);
      if (shouldPrintJson(opts.format)) {
        printJson(result);
      } else {
        printText(`${pastTenseLabel} dictation (${result.state})`);
      }
    });
}
