#!/usr/bin/env node
import { CliError, ExitCode } from "./lib/errors.js";
import { buildProgram } from "./program.js";

async function main(): Promise<void> {
  const program = buildProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof CliError) {
      process.stderr.write(`${err.message}\n`);
      process.exit(err.exitCode);
    }
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${message}\n`);
    process.exit(ExitCode.UserError);
  }
}

void main();
