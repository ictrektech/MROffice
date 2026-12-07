import { createServer } from "node:http";

createServer(async (request, response) => {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const user = token === "alice-token" ? "alice" : token === "bob-token" ? "bob" : null;
  const send = (status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (request.url === "/userinfo") return send(200, user ? { code: 0, data: { sub: user } } : { code: 10001 });
  if (!user) return send(401, { error: "Invalid fixture token" });
  if (request.url === "/api/v1/models") return send(200, { models: [{ qualified: "fixture/chat", endpoints: ["chat_completions"] }] });
  if (request.url !== "/v1/chat/completions" || request.method !== "POST") return send(404, {});
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (JSON.parse(Buffer.concat(chunks)).model !== "fixture/chat" || user !== "alice") return send(403, {});
  response.writeHead(200, { "content-type": "text/event-stream" });
  const data = (delta, finish_reason) => response.write(`data: ${JSON.stringify({
    id: "fixture", object: "chat.completion.chunk", created: 1, model: "fixture/chat",
    choices: [{ index: 0, delta, finish_reason }],
  })}\n\n`);
  data({ role: "assistant", content: "Fixture patent drafting content." }, null);
  data({}, "stop");
  response.end("data: [DONE]\n\n");
}).listen(8080, "0.0.0.0");
