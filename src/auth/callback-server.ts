import { createServer } from "node:http";

export interface CallbackListener {
  /** Resolves with the authorization code, rejects on denial, timeout, or a port conflict. */
  code: Promise<string>;
}

/**
 * Listens on a loopback redirect URI for one OAuth callback carrying `state`.
 * The server closes itself once the callback arrives or `timeoutMs` passes.
 */
export function listenForCallback(redirect: URL, state: string, timeoutMs: number): CallbackListener {
  const { promise: code, resolve, reject } = Promise.withResolvers<string>();

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", redirect);
    if (url.pathname !== redirect.pathname) {
      res.writeHead(404).end();
      return;
    }
    const reply = (status: number, text: string): void => {
      res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(text);
    };

    if (url.searchParams.get("state") !== state) {
      reply(400, "State mismatch; start the login again.");
      return;
    }
    const received = url.searchParams.get("code");
    if (received) {
      reply(200, "Spotify connected. You can close this tab.");
      finish(() => {
        resolve(received);
      });
    } else {
      const message = `Spotify login failed: ${url.searchParams.get("error") ?? "no code returned"}`;
      reply(400, message);
      finish(() => {
        reject(new Error(message));
      });
    }
  });

  const timer = setTimeout(() => {
    finish(() => {
      reject(new Error("Spotify login timed out; start it again."));
    });
  }, timeoutMs);
  timer.unref();

  function finish(settle: () => void): void {
    clearTimeout(timer);
    server.close();
    settle();
  }

  server.on("error", (error) => {
    finish(() => {
      reject(new Error(`Cannot listen on ${redirect.host}: ${error.message}`, { cause: error }));
    });
  });
  server.listen(Number(redirect.port || 80), redirect.hostname.replace(/^\[|\]$/g, ""));

  return { code };
}
