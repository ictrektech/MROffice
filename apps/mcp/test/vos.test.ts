import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../src/config.ts";
import { createEngine } from "../src/engine.ts";
import { startHttp } from "../src/http.ts";
import { HeadlessEditor } from "../src/render.ts";
import { DocumentStore } from "../src/store.ts";

test("projects are scoped by VOS identity and shared with authenticated MCP", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mroffice-vos-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const identity = createHttpServer((req, res) => {
    const token = (req.headers.authorization ?? "").slice(7);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(["alice", "bob"].includes(token)
      ? { code: 0, data: { sub: token, preferred_username: "Same display name" } }
      : { code: 10001 }));
  });
  await new Promise<void>((resolve) => identity.listen(0, "127.0.0.1", resolve));
  t.after(() => { identity.closeAllConnections(); identity.close(); });
  const port = (identity.address() as { port: number }).port;
  const config = loadConfig({
    MROFFICE_MCP_AUTH: "vos",
    MROFFICE_MCP_ENGINE: "none",
    MROFFICE_MCP_PORT: "0",
    MROFFICE_MCP_PUBLIC_URL: "http://mroffice.invalid",
    MROFFICE_MCP_DATA_DIR: dir,
    VOS_OIDC_USERINFO_URL: `http://127.0.0.1:${port}/userinfo`,
  });
  const app = await startHttp({ config, engine: createEngine(config), store: new DocumentStore(dir), renderer: new HeadlessEditor(config) });
  t.after(() => { app.closeAllConnections(); app.close(); });
  const origin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  const headers = (user: string, extras = {}) => ({ Authorization: `Bearer ${user}`, ...extras });
  const projects = origin + "/api/projects";

  const unauthorized = await fetch(projects, { headers: headers("expired") });
  assert.equal(unauthorized.status, 401);
  const created = await fetch(projects, {
    method: "POST", headers: headers("alice", { "X-File-Name": "notes.md" }), body: "Alice only",
  });
  assert.equal(created.status, 201);
  const saved = await created.json();
  const url = `${projects}/${saved.id}`;
  assert.equal((await fetch(url + "/download", { headers: headers("bob") })).status, 404);
  assert.equal((await fetch(url, { method: "DELETE", headers: headers("bob") })).status, 404);
  assert.deepEqual(await (await fetch(projects, { headers: headers("bob") })).json(), { projects: [] });
  assert.equal(await (await fetch(url + "/download", { headers: headers("alice") })).text(), "Alice only");
  assert.equal((await fetch(url, { method: "PUT", headers: headers("alice", { "X-File-Name": "notes.md", "If-Match": "99" }), body: "stale" })).status, 409);

  const client = new Client({ name: "vos-test", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(origin + "/mcp"), { requestInit: { headers: headers("alice") } });
  await client.connect(transport);
  t.after(() => client.close());
  const tools = await client.listTools();
  assert.ok(tools.tools.some(({ name }) => name === "list_documents"));
  const documents = await client.callTool({ name: "list_documents" });
  assert.match(JSON.stringify(documents.structuredContent ?? documents.content), new RegExp(saved.id));
  const doc = await client.callTool({ name: "create_document", arguments: { title: "Agent proof", content: "Draft", kind: "document" } });
  assert.notEqual(doc.isError, true);
  const own = await (await fetch(projects, { headers: headers("alice") })).json();
  assert.equal(own.projects.length, 2);
  await transport.terminateSession();
  const deleted = await fetch(url, { method: "DELETE", headers: headers("alice") });
  assert.equal(deleted.status, 200);
  assert.equal((await fetch(url + "/download", { headers: headers("alice") })).status, 404);
});
