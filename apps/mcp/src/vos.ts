import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";

import { extensionOf, safeFileName } from "./formats.ts";
import { DocumentNotFound, DocumentStore, RevisionConflict } from "./store.ts";

function problem(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

export async function vosIdentity(request: IncomingMessage, userinfo: string) {
  const token = request.headers.authorization?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!token) throw problem(401, "VOS access token required");
  let response: Response;
  try {
    response = await fetch(userinfo, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw problem(503, "VOS identity service unavailable");
  }
  if (response.status === 401 || response.status === 403) throw problem(401, "Invalid VOS access token");
  if (!response.ok) throw problem(503, "VOS identity service unavailable");
  const body = await response.json().catch(() => null);
  if (!body || typeof body !== "object") throw problem(503, "Invalid VOS identity response");
  if (body.code !== undefined && body.code !== 0) throw problem(401, "Invalid VOS access token");
  const claims = body.data ?? body;
  const subject = claims.sub ?? claims.id ?? claims.user_id;
  if ((typeof subject !== "string" || !subject.trim()) && !Number.isSafeInteger(subject)) {
    throw problem(401, "VOS identity is missing its user ID");
  }
  const id = String(subject);
  const name = [claims.nickname, claims.preferred_username, claims.name].find(
    (value) => typeof value === "string" && value.trim(),
  );
  return { id, name: typeof name === "string" ? name.trim().slice(0, 100) : id, token };
}

export async function vosSubject(request: IncomingMessage, userinfo: string): Promise<string> {
  const { id } = await vosIdentity(request, userinfo);
  return createHash("sha256").update(`vos-oidc\0${id}`).digest("hex");
}

export function vosDocuments(dataDir: string, subject: string): DocumentStore {
  return new DocumentStore(join(dataDir, "users", subject));
}

type Send = (response: ServerResponse, status: number, body: unknown, headers?: Record<string, string>) => void;

export async function vosProjectApi(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  store: DocumentStore,
  readBody: (request: IncomingMessage) => Promise<Buffer>,
  send: Send,
  maxFileBytes: number,
): Promise<void> {
  const match = /^\/api\/projects(?:\/([a-z0-9]{12})(\/download)?)?$/.exec(pathname);
  if (!match) return send(response, 404, { error: "Project not found" });
  const [, id, download] = match;
  const method = request.method;
  if (!id && method === "GET") {
    const projects = store.list().flatMap(({ id, revisions }) => {
      const latest = revisions.at(-1);
      return latest ? [{ id, name: latest.name, revision: latest.rev, updatedAt: latest.at, size: latest.bytes }] : [];
    }).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return send(response, 200, { projects });
  }

  try {
    if (id && method === "GET" && download) {
      const doc = store.get(id);
      response.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.current.name)}`,
        "cache-control": "no-store",
        "x-project-revision": String(doc.current.rev),
        "x-file-name": encodeURIComponent(doc.current.name),
        "x-content-type-options": "nosniff",
      });
      response.end(Buffer.from(doc.bytes));
      return;
    }
    if (id && method === "DELETE" && !download) {
      store.meta(id);
      store.remove(id);
      return send(response, 200, { id });
    }
    if (!download && ((!id && method === "POST") || (id && method === "PUT"))) {
      const rawName = request.headers["x-file-name"];
      if (typeof rawName !== "string") throw problem(400, "Missing file name");
      let name: string;
      try {
        name = safeFileName(decodeURIComponent(rawName));
      } catch {
        throw problem(400, "Invalid file name");
      }
      if (!extensionOf(name)) throw problem(400, "File extension required");
      const revision = Number(request.headers["if-match"]);
      if (id && (!Number.isSafeInteger(revision) || revision < 1)) throw problem(400, "Expected a positive If-Match revision");
      const bytes = await readBody(request);
      if (bytes.byteLength > maxFileBytes) throw problem(413, "File too large");
      const saved = id
        ? store.save(id, { name, bytes, by: "person", baseRev: revision })
        : store.create({ name, bytes, by: "person", format: extensionOf(name), title: name });
      return send(response, id ? 200 : 201, { id: saved.id, name, revision: saved.current.rev });
    }
    return send(response, 405, { error: "Method not allowed" });
  } catch (error) {
    if (error instanceof DocumentNotFound) return send(response, 404, { error: "Project not found" });
    if (error instanceof RevisionConflict) return send(response, 409, { error: "Project changed since it was opened" });
    throw error;
  }
}
