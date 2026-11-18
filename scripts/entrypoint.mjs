import { spawn } from "node:child_process";

/**
 * Container entrypoint.
 *
 * A Node script rather than a shell script on purpose: a CRLF checkout on
 * Windows makes `#!/bin/sh` entries fail inside the image with a confusing
 * "not found", and this project is developed on Windows and deployed on Linux.
 */

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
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

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.kill(signal));
}

server.on("exit", (code) => process.exit(code ?? 0));