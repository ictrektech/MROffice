import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

import { LiveConflict, mergeLiveContent } from "./live-merge.ts";
import { vosIdentity } from "./vos.ts";

const MAX_BYTES = 2 * 1024 * 1024;
const PRESENCE_TTL = 15_000;
const SHARED_FORMAT = /\.(?:mrdoc|mrsheet|mrslides)(?:\.json)?$|\.(?:md|markdown|txt)$/i;
const identifier = /^[a-z0-9-]{8,64}$/i;
type Identity = Awaited<ReturnType<typeof vosIdentity>>;
type Grant = { public_directory_uuid: string; public_directory_name: string; writable: boolean };
type Entry = { type: string; basename: string; file_size: number };
type Presence = { user: string; name: string; state: "open" | "editing"; expires: number };
type Room = { peers: Map<string, Presence>; revision?: string };
type LiveDraft = {
  fileRevision: string;
  version: string;
  content: string;
  history: Map<string, string>;
  readers: Set<string>;
  usedAt: number;
};
type Send = (response: ServerResponse, status: number, body: unknown, headers?: Record<string, string>) => void;
type ReadBody = (request: IncomingMessage) => Promise<Buffer>;

function problem(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function filePath(value: string) {
  if (value.length > 4096 || (value && value.split("/").some(
    (part) => !part || part === "." || part === ".." || /[\\\u0000-\u001f\u007f]/.test(part),
  ))) problem(400, "Invalid public file path");
  return value;
}

function revision(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

const encoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function decode(bytes: Uint8Array) {
  try {
    return encoder.decode(bytes);
  } catch {
    return problem(415, "Public editing requires a UTF-8 file");
  }
}

function decodeEnvelope<T>(body: { code: number; data: T }) {
  if (!body || body.code !== 0) {
    if (body?.code === 10051) problem(409, "A public file with that name already exists");
    if ([10001, 10002].includes(body?.code)) problem(403, "VOS refused access to this public directory");
    problem(502, "VOS could not perform the public file operation");
  }
  return body.data;
}

export function createSharedApi(userinfo: string, send: Send, readBody: ReadBody, dataDir?: string) {
  const platform = new URL(userinfo).origin;
  const rooms = new Map<string, Room>();
  const writes = new Map<string, Promise<unknown>>();
  const drafts = new Map<string, LiveDraft>();

  async function withWrite<T>(key: string, operation: () => T | Promise<T>): Promise<T> {
    const pending = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(operation);
    writes.set(key, pending);
    try {
      return await pending;
    } finally {
      if (writes.get(key) === pending) writes.delete(key);
    }
  }

  const liveDirectory = dataDir ? join(dataDir, "public-live") : undefined;
  const draftPath = (key: string) => liveDirectory ? join(liveDirectory, revision(Buffer.from(key))) : undefined;
  function persist(key: string, fileRevision: string, version: string, content: string) {
    const path = draftPath(key);
    if (!path || !liveDirectory) return;
    if (version === fileRevision) {
      rmSync(path, { force: true });
      return;
    }
    mkdirSync(liveDirectory, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}`;
    try {
      writeFileSync(temporary, JSON.stringify({ fileRevision, version, content }), { mode: 0o600 });
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  function restore(key: string, fileRevision: string) {
    const path = draftPath(key);
    if (!path) return undefined;
    try {
      const stored = JSON.parse(readFileSync(path, "utf8"));
      if (stored.fileRevision === fileRevision && typeof stored.content === "string" &&
          revision(Buffer.from(stored.content)) === stored.version) {
        return { version: stored.version as string, content: stored.content as string };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return undefined;
  }

  function prune() {
    const now = Date.now();
    for (const [key, draft] of drafts) {
      if (draft.usedAt + 30 * 60_000 < now && !writes.has(key)) drafts.delete(key);
    }
    for (const [key, room] of rooms) {
      for (const [session, peer] of room.peers) if (peer.expires <= now) room.peers.delete(session);
      if (!room.peers.size) rooms.delete(key);
    }
  }

  async function fetchVOS(user: Identity, endpoint: string, params?: Record<string, string>, body?: unknown) {
    const multipart = body instanceof FormData;
    const url = new URL(endpoint, platform);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${user.token}`, ...(body === undefined || multipart ? {} : { "content-type": "application/json" }) },
        body: multipart ? body : body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(12_000),
        redirect: "error",
      });
    } catch {
      return problem(503, "VOS file service unavailable");
    }
    if (response.status === 401 || response.status === 403) problem(403, "VOS refused access to this public directory");
    if (response.status === 404) problem(404, "Public file not found");
    if (response.status === 413) problem(413, "Public file is too large");
    if (!response.ok) problem(502, "VOS could not perform the public file operation");
    return response;
  }

  async function grants(user: Identity) {
    const response = await fetchVOS(user, "/v1000/nas/users/list-public-directories", undefined, {
      user_id: user.id, page_num: 1, page_size: 1000,
    });
    return decodeEnvelope<{ data: Grant[] }>(await response.json()).data ?? [];
  }

  async function download(user: Identity, params: Record<string, string>) {
    const response = await fetchVOS(user, "/v1000/finder_next/download", params);
    if (!response.headers.has("content-disposition") || !response.body) problem(502, "VOS did not return a public file");
    const reader = response.body.getReader();
    let total = 0;
    const chunks = [];
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BYTES) problem(413, "Public file is too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks, total);
  }

  return async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    prune();
    const user = await vosIdentity(request, userinfo);
    const method = request.method;
    if (url.pathname === "/api/shared" && method === "GET") {
      const directories = (await grants(user)).map(({ public_directory_uuid, public_directory_name, writable }) => ({
        id: public_directory_uuid, name: public_directory_name, writable,
      }));
      return send(response, 200, { directories });
    }

    const directory = url.searchParams.get("directory") ?? "";
    const path = filePath(url.searchParams.get("path") ?? "");
    if (!identifier.test(directory)) problem(400, "Invalid public directory");
    const grant = (await grants(user)).find((entry) => entry.public_directory_uuid === directory);
    if (!grant) problem(403, "VOS refused access to this public directory");
    const params = { adapter: `p_${directory}`, path };
    if (url.pathname === "/api/shared/entries" && method === "GET") {
      const result = await fetchVOS(user, "/v1000/finder_next/index", params);
      const envelope = (await result.text()).split(/\r?\n/).find((line) => line.startsWith("data:"));
      if (!envelope) problem(502, "VOS did not return a directory listing");
      const { files } = decodeEnvelope<{ files: Entry[] }>(JSON.parse(envelope.slice(5)));
      return send(response, 200, { entries: files.filter((item) => item.type === "dir" || SHARED_FORMAT.test(item.basename))
        .map((item) => ({ name: item.basename, folder: item.type === "dir", size: item.file_size })) });
    }

    if (!SHARED_FORMAT.test(path)) problem(415, "Unsupported public file format");
    const key = JSON.stringify([directory, path]);
    if (url.pathname === "/api/shared/live" && (method === "GET" || method === "PUT")) {
      if (!grant.writable) problem(403, "Public directory is read-only");
      // Each participant must have permission to download the underlying file.
      let draft = drafts.get(key);
      if (!draft?.readers.has(user.id)) {
        const bytes = await download(user, params);
        draft = drafts.get(key);
        if (!draft) {
          if (drafts.size >= 32) problem(503, "Too many live public files are open");
          const base = decode(bytes);
          const fileRevision = revision(bytes);
          const { version, content } = restore(key, fileRevision) ?? { version: fileRevision, content: base };
          const history = new Map([[fileRevision, base], [version, content]]);
          draft = { fileRevision, version, content, history, readers: new Set(), usedAt: Date.now() };
          drafts.set(key, draft);
        }
        draft.readers.add(user.id);
      }
      draft.usedAt = Date.now();
      if (method === "PUT") {
        const baseVersion = request.headers["if-match"];
        if (typeof baseVersion !== "string" || !/^[a-f0-9]{64}$/.test(baseVersion)) problem(400, "Expected a live version in If-Match");
        const bytes = await readBody(request);
        if (bytes.length > MAX_BYTES) problem(413, "Public file is too large");
        const body = decode(bytes);
        const active = draft;
        await withWrite(key, () => {
          const base = active.history.get(baseVersion);
          if (base === undefined) problem(409, "Live edit base expired. Keep your copy and reopen the public file.");
          let merged: string;
          try {
            merged = mergeLiveContent(path, base, body, active.content);
          } catch (error) {
            if (error instanceof LiveConflict) problem(409, error.message);
            throw error;
          }
          if (Buffer.byteLength(merged) > MAX_BYTES) problem(413, "Public file is too large");
          const version = revision(Buffer.from(merged));
          if (active.version !== version) {
            persist(key, active.fileRevision, version, merged);
            active.version = version;
            active.content = merged;
            active.history.set(version, merged);
            let size = [...active.history.values()].reduce((total, text) => total + Buffer.byteLength(text), 0);
            for (const [oldVersion, text] of active.history) {
              if (active.history.size <= 24 && size <= 2 * MAX_BYTES) break;
              if (oldVersion === version) continue;
              active.history.delete(oldVersion);
              size -= Buffer.byteLength(text);
            }
          }
        });
      }
      const seen = url.searchParams.get("version");
      const fileSeen = url.searchParams.get("fileRevision");
      if (method === "GET" && seen && fileSeen && fileSeen !== draft.fileRevision &&
          !draft.history.has(seen)) problem(409, "The public file changed outside this editing session. Keep your copy and reopen.");
      if (method === "GET" && seen === draft.version && fileSeen === draft.fileRevision) {
        response.writeHead(204, { "cache-control": "no-store" });
        response.end();
        return;
      }
      return send(response, 200, { version: draft.version, fileRevision: draft.fileRevision, content: draft.content });
    }
    if (url.pathname === "/api/shared/file" && method === "GET") {
      const bytes = await download(user, params);
      decode(bytes);
      const saved = revision(bytes);
      const draft = drafts.get(key);
      if (draft && draft.fileRevision !== saved && !writes.has(key)) drafts.delete(key);
      response.writeHead(200, {
        "content-type": "application/octet-stream", "x-content-type-options": "nosniff",
        "cache-control": "no-store", "x-file-revision": saved, "x-file-writable": String(grant.writable),
      });
      response.end(bytes);
      return;
    }
    if (url.pathname === "/api/shared/file" && method === "POST") {
      if (!grant.writable) problem(403, "Public directory is read-only");
      const bytes = await readBody(request);
      decode(bytes);
      if (bytes.length > MAX_BYTES) problem(413, "Public file is too large");
      const name = posix.basename(path);
      if (Buffer.byteLength(name) > 255) problem(400, "Public file name is too long");
      const parent = posix.dirname(path);
      const fields = new FormData();
      fields.set("adapter", params.adapter);
      fields.set("path", parent === "." ? "" : parent);
      fields.set("name", name);
      fields.set("conflict_strategy", "reject");
      fields.set("file", new Blob([new Uint8Array(bytes)]), name);
      const result = await fetchVOS(user, "/v1000/finder_next/upload", undefined, fields);
      decodeEnvelope(await result.json());
      return send(response, 201, { revision: revision(bytes) });
    }
    if (url.pathname === "/api/shared/file" && method === "PUT") {
      if (!grant.writable) problem(403, "Public directory is read-only");
      const expected = request.headers["if-match"];
      if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected)) problem(400, "Expected a file revision in If-Match");
      const bytes = await readBody(request);
      const content = decode(bytes);
      if (Buffer.byteLength(JSON.stringify({ ...params, content })) > MAX_BYTES) problem(413, "Public file is too large");
      const liveVersion = request.headers["x-live-version"];
      const savedRevision = await withWrite(key, async () => {
        const draft = drafts.get(key);
        if (draft && (liveVersion
          ? liveVersion !== draft.version || revision(bytes) !== draft.version
          : draft.version !== draft.fileRevision)) {
          problem(409, "Live file changed. Wait for synchronization before saving.");
        }
        if (revision(await download(user, params)) !== expected) problem(409, "Public file changed. Keep a copy of your edits and reopen the file.");
        const result = await fetchVOS(user, "/v1000/finder_next/save", undefined, { ...params, content });
        decodeEnvelope(await result.json());
        const saved = revision(bytes);
        const room = rooms.get(key);
        if (room) room.revision = saved;
        if (draft) {
          draft.fileRevision = saved;
          draft.version = saved;
          draft.content = content;
          draft.history.set(saved, content);
        }
        persist(key, saved, saved, content);
        return saved;
      });
      return send(response, 200, { revision: savedRevision });
    }
    if (url.pathname === "/api/shared/presence" && method === "POST") {
      const bytes = await readBody(request);
      if (bytes.length > 256) problem(413, "Presence request too large");
      let input;
      try { input = JSON.parse(bytes.toString()); } catch { problem(400, "Invalid presence request"); }
      const { session, state } = input ?? {};
      if (typeof session !== "string" || !identifier.test(session) || !["open", "editing", "closed"].includes(state)) {
        problem(400, "Invalid presence request");
      }
      const effectiveState = state === "editing" && grant.writable ? "editing" : "open";
      const room: Room = rooms.get(key) ?? { peers: new Map<string, Presence>() };
      const peerKey = JSON.stringify([user.id, session]);
      if (state === "closed") room.peers.delete(peerKey);
      else room.peers.set(peerKey, { user: user.id, name: user.name, state: effectiveState, expires: Date.now() + PRESENCE_TTL });
      if (room.peers.size) rooms.set(key, room);
      else rooms.delete(key);
      const peers = new Map<string, { name: string; state: Presence["state"] }>();
      for (const peer of room.peers.values()) {
        if (peer.user !== user.id && peers.get(peer.user)?.state !== "editing") {
          peers.set(peer.user, { name: peer.name, state: peer.state });
        }
      }
      return send(response, 200, { people: [...peers.values()], revision: room.revision ?? null, writable: grant.writable });
    }
    return send(response, 405, { error: "Method not allowed" });
  };
}
