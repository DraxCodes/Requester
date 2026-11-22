import { createServer } from "node:http";

/**
 * A local stand-in for an operator's release manifest.
 *
 * The update row fetches one JSON document and turns it into a sentence, so the
 * capture run needs to control that document to photograph each state: a newer
 * version, the same version, and a feed that fails. Like `arr-stub.mjs`, this is
 * deliberately small — one path, a mutable version, a fail switch — and it is
 * never part of the image.
 */
export async function startUpdateStub({ version = "0.1.0" } = {}) {
  const calls = [];
  let state = { version, fail: false };

  function configure(next) {
    state = { ...state, ...next };
  }

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    calls.push(`${request.method} ${path}`);

    if (path !== "/update.json") {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "not found" }));
      return;
    }

    if (state.fail) {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end("the release feed is down");
      return;
    }

    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ version: state.version }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  return {
    url: `http://127.0.0.1:${port}/update.json`,
    calls,
    configure,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}