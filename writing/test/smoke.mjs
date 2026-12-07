import assert from "node:assert/strict";

const api = "http://writing:5000/api/v1/ai";
async function request(path, user, options = {}) {
  const headers = { ...options.headers, ...(user && { authorization: `Bearer ${user}-token` }) };
  return fetch(api + path, { ...options, headers, signal: AbortSignal.timeout(120000) });
}
const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
for (let i = 0; ; i += 1) {
  try { await fetch("http://writing:5000/health", { signal: AbortSignal.timeout(1000) }); break; }
  catch (error) {
    if (i === 40) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
assert.equal((await request("/models", null)).status, 401);
const catalog = await request("/models", "alice");
assert.equal(catalog.status, 200, await catalog.clone().text());
assert.equal((await catalog.json()).selected, "fixture/chat");
const created = await request("/sessions", "alice", post({ title: "Drafting fixture", skill: "patent-disclosure" }));
assert.equal(created.status, 200);
const { id } = await created.json();
assert.deepEqual(await (await request("/sessions", "bob")).json(), { sessions: [] });
assert.equal((await request(`/sessions/${id}/draft`, "bob")).status, 404);
let turn;
for (let i = 0; i < 10; i += 1) {
  turn = await request(`/sessions/${id}/chat`, "alice", post({ prompt: "Write a generic test paragraph", language: "en" }));
  if (turn.status !== 503) break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
assert.equal(turn.status, 200, await turn.clone().text());
const events = await turn.text();
assert.match(events, /Fixture patent drafting content/);
assert.match(events, /"type":\s*"done"/);
assert.equal((await request(`/sessions/${id}`, "alice", { method: "DELETE" })).status, 200);
console.log("VOS identity isolation, V-Scheduler model selection, Pi inference and project cleanup verified.");
