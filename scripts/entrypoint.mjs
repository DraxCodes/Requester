import { spawn } from "node:child_process";
import os from "node:os";

/**
 * Container entrypoint.
 *
 * A Node script rather than a shell script on purpose: a CRLF checkout on
 * Windows makes `#!/bin/sh` entries fail inside the image with a confusing
 * "not found", and this project is developed on Windows and deployed on Linux.
 */

let activeChild = null;

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    activeChild?.kill(signal);
  });
}

function exitCodeFor(code, signal) {
  return code ?? (signal ? 128 + (os.constants.signals[signal] ?? 1) : 1);
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    activeChild = child;
    child.on("error", (error) => {
      if (activeChild === child) activeChild = null;
      reject(error);
    });
    child.on("exit", (code, signal) => {
      if (activeChild === child) activeChild = null;
      if (code === 0) resolve();
      else {
        const detail = signal ? `signal ${signal}` : `code ${code}`;
        reject(new Error(`${command} ${args.join(" ")} exited with ${detail}`));
      }
    });
  });
}

try {
  await run(process.execPath, ["scripts/migrate.mjs"]);
} catch (error) {
  process.stderr.write(`[requester] migration failed: ${error instanceof Error ? error.message : error}\n`);
  process.exit(1);
}

const server = spawn(process.execPath, ["server.js"], { stdio: "inherit" });
activeChild = server;

server.on("error", (error) => {
  process.stderr.write(`[requester] server failed to start: ${error instanceof Error ? error.message : error}\n`);
  process.exit(1);
});

server.on("exit", (code, signal) => {
  activeChild = null;
  process.exit(exitCodeFor(code, signal));
});