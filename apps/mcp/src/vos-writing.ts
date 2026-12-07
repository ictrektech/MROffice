import { createServer, request as requestHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { request as requestHttps } from "node:https";

function proxy(request: IncomingMessage, response: ServerResponse, destination: URL): Promise<void> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    for (const name of ["authorization", "accept", "content-type", "content-length"]) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const connect = destination.protocol === "https:" ? requestHttps : requestHttp;
    const upstream = connect(destination, { method: request.method, headers }, (answer) => {
      response.statusCode = answer.statusCode ?? 502;
      for (const name of ["content-type", "content-length", "content-disposition", "cache-control", "x-accel-buffering"]) {
        const value = answer.headers[name];
        if (typeof value === "string") response.setHeader(name, value);
      }
      answer.on("error", () => response.destroy());
      answer.pipe(response);
    });
    upstream.setTimeout(300000, () => upstream.destroy());
    upstream.on("error", () => {
      if (response.headersSent) response.destroy();
      else {
        response.writeHead(502, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "Writing dependency unavailable" }));
      }
    });
    response.once("close", () => {
      upstream.destroy();
      resolve();
    });
    request.pipe(upstream);
  });
}

export function writingProxy(request: IncomingMessage, response: ServerResponse, url: URL, writer: string): Promise<void> {
  const path = url.pathname.slice("/writing/".length);
  if (!path || decodeURIComponent(path).split("/").some((segment) => segment === ".." || segment === ".")) {
    response.writeHead(404).end();
    return Promise.resolve();
  }
  const target = new URL(writer);
  target.pathname = "/api/v1/ai/" + path;
  target.search = url.search;
  return proxy(request, response, target);
}

export function startWritingUpstream(userinfo: string, scheduler: string, port: number) {
  const paths = new Map([
    ["GET /userinfo", new URL(userinfo)],
    ["GET /api/v1/models", new URL("/api/v1/models", scheduler)],
    ["POST /v1/chat/completions", new URL("/v1/chat/completions", scheduler)],
  ]);
  const server = createServer((request, response) => {
    const destination = paths.get(`${request.method} ${request.url}`);
    if (!destination || !request.headers.authorization?.startsWith("Bearer ")) {
      response.writeHead(404).end();
      return;
    }
    void proxy(request, response, destination);
  });
  return new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => resolve(server));
  });
}
