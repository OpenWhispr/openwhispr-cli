import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RemoteBackend } from "../dist/backends/remote.js";
import { CliError, ExitCode } from "../dist/lib/errors.js";
import { buildProgram } from "../dist/program.js";

const TEST_TOKEN = "bridge-secret-token";
const CLI_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js");

function startMockBridge(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization,
    });
    if (req.headers.authorization !== `Bearer ${TEST_TOKEN}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    const reply = handler(req);
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        port,
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function runCliProcess(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function getClosedPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function writeBridge(homeDir, port, token = TEST_TOKEN) {
  const dir = join(homeDir, ".openwhispr");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "cli-bridge.json"), JSON.stringify({ version: 1, port, token }), {
    mode: 0o600,
  });
}

async function writeCliConfig(homeDir, config) {
  const dir = join(homeDir, ".openwhispr");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "cli-config.json"), JSON.stringify(config), { mode: 0o600 });
}

async function runInProcess(args, { isTTY = false } = {}) {
  let stdout = "";
  const origWrite = process.stdout.write.bind(process.stdout);
  const origIsTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");

  Object.defineProperty(process.stdout, "isTTY", {
    value: isTTY,
    configurable: true,
    writable: true,
  });
  process.stdout.write = (chunk) => {
    stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    return true;
  };

  try {
    const program = buildProgram();
    program.exitOverride();
    await program.parseAsync(["node", "openwhispr", ...args]);
    return { stdout };
  } finally {
    process.stdout.write = origWrite;
    if (origIsTTY) {
      Object.defineProperty(process.stdout, "isTTY", origIsTTY);
    } else {
      delete process.stdout.isTTY;
    }
  }
}

describe("openwhispr dictation commands", () => {
  let homeDir;
  let savedHome;
  let savedUserProfile;
  let savedBackendEnv;

  beforeEach(async () => {
    savedHome = process.env.HOME;
    savedUserProfile = process.env.USERPROFILE;
    savedBackendEnv = process.env.OPENWHISPR_BACKEND;
    delete process.env.OPENWHISPR_BACKEND;

    homeDir = await fs.mkdtemp(join(tmpdir(), "openwhispr-cli-dictation-test-"));
    process.env.HOME = homeDir;
    process.env.USERPROFILE = homeDir;
  });

  afterEach(async () => {
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
    if (savedUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = savedUserProfile;
    if (savedBackendEnv === undefined) delete process.env.OPENWHISPR_BACKEND;
    else process.env.OPENWHISPR_BACKEND = savedBackendEnv;

    await fs.rm(homeDir, { recursive: true, force: true });
  });

  it("queries dictation status with TTY text vs non-TTY/--format json output", async () => {
    const bridge = await startMockBridge((req) => {
      assert.equal(req.method, "GET");
      assert.equal(req.url, "/v1/dictation/status");
      return { body: { data: { state: "recording", recording: true } } };
    });

    try {
      await writeBridge(homeDir, bridge.port);

      const ttyOut = await runInProcess(["dictation", "status"], { isTTY: true });
      assert.equal(ttyOut.stdout, "Dictation: recording\n");

      const nonTtyOut = await runInProcess(["dictation", "status"], { isTTY: false });
      assert.deepEqual(JSON.parse(nonTtyOut.stdout), {
        state: "recording",
        recording: true,
      });

      const explicitJsonOnTty = await runInProcess(["dictation", "status", "--format", "json"], {
        isTTY: true,
      });
      assert.deepEqual(JSON.parse(explicitJsonOnTty.stdout), {
        state: "recording",
        recording: true,
      });

      const explicitTextOnNonTty = await runInProcess(["dictation", "status", "--format", "text"], {
        isTTY: false,
      });
      assert.equal(explicitTextOnNonTty.stdout, "Dictation: recording\n");
      assert.equal(bridge.requests.length, 4);
    } finally {
      await bridge.close();
    }
  });

  it("supports dictation toggle default mode and explicit --mode dictation", async () => {
    const bridge = await startMockBridge((req) => {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/v1/dictation/toggle");
      return { body: { data: { action: "toggle", state: "recording" } } };
    });

    try {
      await writeBridge(homeDir, bridge.port);

      const ttyRes = await runInProcess(["dictation", "toggle"], { isTTY: true });
      assert.equal(ttyRes.stdout, "Toggled dictation (recording)\n");

      const jsonRes = await runInProcess(
        ["dictation", "toggle", "--mode", "dictation", "--format", "json"],
        { isTTY: true }
      );
      assert.deepEqual(JSON.parse(jsonRes.stdout), {
        action: "toggle",
        state: "recording",
      });
      assert.equal(bridge.requests.length, 2);
    } finally {
      await bridge.close();
    }
  });

  it("supports dictation toggle --mode voice-agent, translation, and meeting", async () => {
    const bridge = await startMockBridge((req) => {
      assert.equal(req.method, "POST");
      const match = /^\/v1\/(voice-agent|translation|meeting)\/toggle$/.exec(req.url ?? "");
      assert.ok(match, `unexpected URL ${req.url}`);
      return { body: { data: { action: "toggle", target: match[1] } } };
    });

    try {
      await writeBridge(homeDir, bridge.port);

      for (const mode of ["voice-agent", "translation", "meeting"]) {
        const ttyRes = await runInProcess(["dictation", "toggle", "--mode", mode], {
          isTTY: true,
        });
        assert.equal(ttyRes.stdout, `Toggled ${mode}\n`);

        const jsonRes = await runInProcess(["dictation", "toggle", "--mode", mode], {
          isTTY: false,
        });
        assert.deepEqual(JSON.parse(jsonRes.stdout), {
          action: "toggle",
          target: mode,
        });
      }

      assert.deepEqual(
        bridge.requests.map((r) => r.url),
        [
          "/v1/voice-agent/toggle",
          "/v1/voice-agent/toggle",
          "/v1/translation/toggle",
          "/v1/translation/toggle",
          "/v1/meeting/toggle",
          "/v1/meeting/toggle",
        ]
      );
    } finally {
      await bridge.close();
    }
  });

  it("supports dictation start, stop, and cancel subcommands", async () => {
    const stateByAction = {
      start: "recording",
      stop: "processing",
      cancel: "idle",
    };

    const bridge = await startMockBridge((req) => {
      assert.equal(req.method, "POST");
      const match = /^\/v1\/dictation\/(start|stop|cancel)$/.exec(req.url ?? "");
      assert.ok(match, `unexpected URL ${req.url}`);
      const action = match[1];
      return { body: { data: { action, state: stateByAction[action] } } };
    });

    try {
      await writeBridge(homeDir, bridge.port);

      const startTty = await runInProcess(["dictation", "start"], { isTTY: true });
      assert.equal(startTty.stdout, "Started dictation (recording)\n");
      const startJson = await runInProcess(["dictation", "start"], { isTTY: false });
      assert.deepEqual(JSON.parse(startJson.stdout), {
        action: "start",
        state: "recording",
      });

      const stopTty = await runInProcess(["dictation", "stop"], { isTTY: true });
      assert.equal(stopTty.stdout, "Stopped dictation (processing)\n");
      const stopJson = await runInProcess(["dictation", "stop", "--format", "json"], {
        isTTY: true,
      });
      assert.deepEqual(JSON.parse(stopJson.stdout), {
        action: "stop",
        state: "processing",
      });

      const cancelTty = await runInProcess(["dictation", "cancel"], { isTTY: true });
      assert.equal(cancelTty.stdout, "Canceled dictation (idle)\n");
      const cancelJson = await runInProcess(["dictation", "cancel"], { isTTY: false });
      assert.deepEqual(JSON.parse(cancelJson.stdout), {
        action: "cancel",
        state: "idle",
      });
    } finally {
      await bridge.close();
    }
  });

  it("rejects invalid --mode and --format values with exit code 1", async () => {
    await assert.rejects(
      () => runInProcess(["dictation", "toggle", "--mode", "bogus"]),
      (err) => err instanceof CliError && err.exitCode === ExitCode.UserError
    );

    await assert.rejects(
      () => runInProcess(["dictation", "status", "--format", "table"]),
      (err) => err instanceof CliError && err.exitCode === ExitCode.UserError
    );
  });

  it("fails with exit code 1 when --remote or OPENWHISPR_BACKEND=remote is forced", async () => {
    const expectedMessage =
      "Dictation control is only supported against the local desktop app (cannot be used with --remote).";

    const remote = new RemoteBackend("https://api.openwhispr.com", "owk_test_key");
    await assert.rejects(() => remote.getDictationStatus(), {
      exitCode: ExitCode.UserError,
      message: expectedMessage,
    });
    await assert.rejects(() => remote.controlDictation("toggle"), {
      exitCode: ExitCode.UserError,
      message: expectedMessage,
    });
    await assert.rejects(() => remote.toggleMode("meeting"), {
      exitCode: ExitCode.UserError,
      message: expectedMessage,
    });

    for (const subargs of [
      ["dictation", "status", "--remote"],
      ["--remote", "dictation", "toggle"],
      ["dictation", "toggle", "--mode", "voice-agent", "--remote"],
      ["dictation", "start", "--remote"],
      ["dictation", "stop", "--remote"],
      ["dictation", "cancel", "--remote"],
    ]) {
      await assert.rejects(
        () => runInProcess(subargs),
        (err) =>
          err instanceof CliError &&
          err.exitCode === ExitCode.UserError &&
          err.message === expectedMessage
      );
    }

    process.env.OPENWHISPR_BACKEND = "remote";
    await assert.rejects(
      () => runInProcess(["dictation", "toggle"]),
      (err) =>
        err instanceof CliError &&
        err.exitCode === ExitCode.UserError &&
        err.message === expectedMessage
    );

    delete process.env.OPENWHISPR_BACKEND;
    await writeCliConfig(homeDir, {
      backend: "remote",
      apiBase: "https://api.openwhispr.com",
      apiKey: "owk_live_configured_key",
    });
    await assert.rejects(
      () => runInProcess(["dictation", "status"]),
      (err) =>
        err instanceof CliError &&
        err.exitCode === ExitCode.UserError &&
        err.message === expectedMessage
    );
  });

  it("fails with exit code 2 when local desktop bridge is missing or unreachable (even if remote API key is configured)", async () => {
    await writeCliConfig(homeDir, {
      backend: "auto",
      apiBase: "https://api.openwhispr.com",
      apiKey: "owk_live_configured_key",
    });

    await assert.rejects(
      () => runInProcess(["dictation", "status"]),
      (err) => err instanceof CliError && err.exitCode === ExitCode.BackendUnreachable
    );

    const deadPort = await getClosedPort();
    await writeBridge(homeDir, deadPort);

    await assert.rejects(
      () => runInProcess(["dictation", "toggle"]),
      (err) => err instanceof CliError && err.exitCode === ExitCode.BackendUnreachable
    );

    // Older desktop bridge (<=1.12.6) without /v1/dictation/* returns 404 -> actionable upgrade message.
    const legacyBridge = await startMockBridge(() => ({
      status: 404,
      body: { error: { code: "not_found", message: "Not found" } },
    }));
    try {
      await writeBridge(homeDir, legacyBridge.port);
      await assert.rejects(
        () => runInProcess(["dictation", "toggle"]),
        (err) =>
          err instanceof CliError &&
          err.exitCode === ExitCode.UserError &&
          /newer version of the OpenWhispr desktop app/.test(err.message)
      );
    } finally {
      await legacyBridge.close();
    }
  });

  it("verifies real CLI process exit codes 0, 1, and 2", async () => {
    const childEnv = { ...process.env, HOME: homeDir, USERPROFILE: homeDir };

    const remoteRun = await runCliProcess(["dictation", "toggle", "--remote"], childEnv);
    assert.equal(remoteRun.status, 1);
    assert.match(
      remoteRun.stderr,
      /Dictation control is only supported against the local desktop app/
    );

    const unreachableRun = await runCliProcess(["dictation", "status"], childEnv);
    assert.equal(unreachableRun.status, 2);

    const bridge = await startMockBridge(() => ({
      body: { data: { state: "idle", recording: false } },
    }));
    try {
      await writeBridge(homeDir, bridge.port);
      const okRun = await runCliProcess(["dictation", "status"], childEnv);
      assert.equal(okRun.status, 0);
      assert.deepEqual(JSON.parse(okRun.stdout), { state: "idle", recording: false });
    } finally {
      await bridge.close();
    }
  });
});
