import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import test from "node:test";

import { createSharedApi } from "../src/vos-shared.ts";

async function readBody(request: IncomingMessage) {
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  return { url: `http://127.0.0.1:${address.port}`, close: () => server.close() };
}

test("two VOS users see editing status and cannot overwrite a stale shared revision", async (t) => {
  let contents = "First draft";
  const directory = "test-folder";
  const grants = { alice: true, bob: true, guest: false };
  const paths: string[] = [];
  const vos = await listen(async (req, res) => {
    const name = req.headers.authorization?.split(" ")[1] as keyof typeof grants;
    const url = new URL(req.url!, "http://localhost");
    paths.push(url.pathname);
    const ok = (data: unknown) => send(res, 200, { code: 0, data });
    if (url.pathname === "/v1000/oauth2/userinfo") return send(res, 200, { sub: name, nickname: name });
    if (url.pathname === "/v1000/nas/users/list-public-directories") {
      assert.equal(JSON.parse((await readBody(req)).toString()).user_id, name);
      return ok({ data: name === "guest" ? [] : [{ public_directory_uuid: directory, public_directory_name: "Test", writable: grants[name] }] });
    }
    if (url.pathname === "/v1000/finder_next/download") {
      res.writeHead(200, { "content-disposition": 'attachment; filename="draft.txt"' });
      res.end(contents);
      return;
    }
    if (url.pathname === "/v1000/finder_next/upload") {
      const payload = new Response(await readBody(req), { headers: { "content-type": req.headers["content-type"]! } });
      const fields = await payload.formData();
      assert.equal(fields.get("adapter"), `p_${directory}`);
      assert.equal(fields.get("conflict_strategy"), "reject");
      assert.equal(fields.get("name"), "draft.txt");
      assert.equal(fields.get("path"), "");
      if (contents) return send(res, 200, { code: 10051 });
      contents = await (fields.get("file") as File).text();
      return ok("");
    }
    if (url.pathname === "/v1000/finder_next/save") {
      const request = JSON.parse((await readBody(req)).toString());
      assert.equal(request.adapter, `p_${directory}`);
      assert.equal(request.path, "draft.txt");
      contents = request.content;
      return ok("");
    }
    send(res, 404, {});
  });
  t.after(vos.close);
  const handle = createSharedApi(`${vos.url}/v1000/oauth2/userinfo`, send, readBody);
  const app = await listen((req, res) => {
    void handle(req, res, new URL(req.url!, "http://localhost")).catch((error) => send(res, error.status ?? 500, { error: error.message }));
  });
  t.after(app.close);

  const request = (user: keyof typeof grants, endpoint: string, options?: RequestInit) =>
    fetch(`${app.url}/api/shared${endpoint}?directory=${directory}&path=draft.txt`, {
      ...options, headers: { authorization: `Bearer ${user}`, ...options?.headers },
    });
  const join = async (user: "alice" | "bob", state: string) =>
    (await request(user, "/presence", { method: "POST", body: JSON.stringify({ session: `${user}-session`, state }) })).json();

  const loaded = await request("alice", "/file");
  const expected = loaded.headers.get("x-file-revision");
  assert(expected);
  assert.equal(await loaded.text(), contents);
  assert.deepEqual((await join("alice", "editing")).people, []);
  assert.deepEqual((await join("bob", "open")).people, [{ name: "alice", state: "editing" }]);

  const save = (user: "alice" | "bob", body: string) => request(user, "/file", {
    method: "PUT", headers: { "if-match": expected }, body,
  });
  const results = await Promise.all([save("alice", "Alice's revision"), save("bob", "Bob's revision")]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  const saved = await results.find(({ status }) => status === 200)!.json();
  assert.equal((await join("bob", "open")).revision, saved.revision);
  assert.equal(paths.filter((path) => path === "/v1000/finder_next/save").length, 1);

  grants.bob = false;
  assert.equal((await save("bob", "Not allowed")).status, 403);
  assert.equal((await request("guest", "/file")).status, 403);
  assert.equal((await request("guest", "/presence", { method: "POST", body: "{}" })).status, 403);
  await join("alice", "closed");
  assert.deepEqual((await join("bob", "open")).people, []);

  contents = "";
  grants.bob = true;
  const created = await request("alice", "/file", { method: "POST", body: "abc def" });
  assert.equal(created.status, 201);
  const original = await created.json();
  assert.equal((await request("bob", "/file", { method: "POST", body: "overwrite" })).status, 409);
  assert.equal(contents, "abc def");
  const start = await (await request("alice", "/live")).json();
  assert.equal(start.content, contents);
  const edit = (user: "alice" | "bob", value: string) => request(user, "/live", {
    method: "PUT", headers: { "if-match": start.version }, body: value,
  });
  const firstEdit = await edit("alice", "ABC def");
  assert.equal(firstEdit.status, 200);
  const secondEdit = await edit("bob", "abc DEF");
  assert.equal(secondEdit.status, 200);
  const head = await secondEdit.json();
  assert.equal(head.content, "ABC DEF");
  assert.equal(contents, "abc def");
  assert.equal((await (await request("alice", "/live")).json()).content, head.content);
  assert.equal((await edit("alice", "overlap")).status, 409);
  const savedLive = await request("bob", "/file", {
    method: "PUT", headers: { "if-match": original.revision, "x-live-version": head.version }, body: head.content,
  });
  assert.equal(savedLive.status, 200);
  assert.equal(contents, "ABC DEF");
});
