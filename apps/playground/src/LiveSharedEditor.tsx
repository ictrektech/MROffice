import { useEffect, useRef, useState, type ComponentType } from "react";
import type { EditorProps, LocalFile, SavedFile } from "@mrnote/core";
import { LiveConflict, mergeLiveContent } from "../../mcp/src/live-merge";
import { saveSharedFile, type SharedFile } from "./VosShared";
import { vosRequest } from "./vos";

type State = { version: string; fileRevision: string; content: string };
export type SharedSave = () => Promise<{ revision: string; dirty: boolean }>;
type Props = {
  Editor: ComponentType<EditorProps>;
  file: LocalFile;
  shared: SharedFile;
  zh: boolean;
  onDirty: (dirty: boolean) => void;
  onSaveRequest: () => void;
  registerSave: EditorProps["registerSave"];
  registerSharedSave: (save: SharedSave) => () => void;
};

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();
const tick = 800;

async function readSaved(save: (() => SavedFile | Promise<SavedFile>) | undefined) {
  if (!save) throw new Error("Editor is still loading");
  const result = await save();
  if (result.bytes instanceof Blob) return decoder.decode(await result.bytes.arrayBuffer());
  return decoder.decode(result.bytes);
}

export function LiveSharedEditor(props: Props) {
  const { Editor, file, shared, zh } = props;
  const current = useRef(props);
  current.current = props;
  const shell = useRef<HTMLDivElement>(null);
  const saver = useRef<(() => SavedFile | Promise<SavedFile>) | undefined>(undefined);
  const [document, setDocument] = useState({ file, displayVersion: undefined as string | undefined });
  const [issue, setIssue] = useState<"connection" | "conflict" | undefined>();
  const [ready, setReady] = useState(false);
  const latest = useRef<State>({ version: shared.revision, fileRevision: shared.revision, content: decoder.decode(file.bytes) });
  const edits = useRef(0);
  const sent = useRef(0);
  const update = useRef<() => void>(() => {});

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const params = new URLSearchParams({ directory: shared.directory, path: shared.path });
    const endpoint = `${import.meta.env.BASE_URL}api/shared/live`;
    let timer: number | undefined;
    let pending: Promise<State> | undefined;
    let blocked = false;
    let publishing = false;
    let shown = decoder.decode(file.bytes);
    let displayVersion = 0;
    let dirty = false;
    const publishDirty = () => {
      const next = edits.current !== sent.current || latest.current.version !== latest.current.fileRevision;
      if (next !== dirty) {
        dirty = next;
        current.current.onDirty(dirty);
      }
    };

    function display(content: string) {
      if (content === shown) return;
      shown = content;
      displayVersion += 1;
      setDocument({ file: { ...file, bytes: encoder.encode(content) }, displayVersion: String(displayVersion) });
    }

    async function request() {
      if (blocked) throw new Error("Concurrent edits overlap. Download a copy and reopen the file.");
      const before = latest.current;
      const generation = edits.current;
      if (generation !== sent.current) {
        const submitted = await readSaved(saver.current);
        const result = await vosRequest(`${endpoint}?${params}`, {
          method: "PUT", signal, headers: { "if-match": before.version, "content-type": "application/octet-stream" },
          body: encoder.encode(submitted),
        });
        const accepted: State = await result.json();
        if (signal.aborted) throw signal.reason;
        latest.current = accepted;
        sent.current = generation;
        shown = submitted;
        if (edits.current === generation) {
          display(accepted.content);
        } else if (accepted.content !== submitted) {
          const local = await readSaved(saver.current);
          shown = local;
          display(mergeLiveContent(shared.path, submitted, local, accepted.content));
        }
      } else {
        const query = new URLSearchParams(params);
        query.set("version", before.version);
        query.set("fileRevision", before.fileRevision);
        const result = await vosRequest(`${endpoint}?${query}`, { signal });
        if (result.status !== 204) {
          const remote: State = await result.json();
          if (signal.aborted) throw signal.reason;
          // An edit started during this read. Send it using the snapshot it saw.
          const input = window.document.activeElement;
          const composingCell = /\.(?:mrsheet|mrslides)(?:\.json)?$/i.test(shared.path) &&
            input?.matches("input, textarea, [contenteditable=true]") && shell.current?.contains(input);
          if (edits.current === generation && !composingCell) {
            latest.current = remote;
            display(remote.content);
          }
        }
      }
      publishDirty();
      setReady(true);
      setIssue(undefined);
      return latest.current;
    }

    function sync() {
      if (pending) return pending;
      const work = request().catch((error) => {
        if (!signal.aborted) {
          blocked = (error as { status?: number }).status === 409 || error instanceof LiveConflict;
          setIssue(blocked ? "conflict" : "connection");
        }
        throw error;
      }).finally(() => { if (pending === work) pending = undefined; });
      return pending = work;
    }

    function schedule(delay: number) {
      window.clearTimeout(timer);
      if (signal.aborted || blocked) return;
      timer = window.setTimeout(() => {
        if (publishing) {
          schedule(tick);
          return;
        }
        void sync().catch(() => {}).finally(() => schedule(edits.current !== sent.current && !blocked ? 350 : tick));
      }, delay);
    }

    update.current = () => {
      edits.current += 1;
      publishDirty();
      schedule(220);
    };

    const unregister = current.current.registerSharedSave(async () => {
      publishing = true;
      try {
        await sync();
        if (edits.current !== sent.current) await sync();
        const joined = latest.current;
        if (edits.current !== sent.current) throw new Error("Wait for live synchronization before saving.");
        const saved = await saveSharedFile({ ...shared, revision: joined.fileRevision },
          new Blob([joined.content]), joined.version);
        latest.current = { ...latest.current, fileRevision: saved.revision };
        publishDirty();
        return { ...saved, dirty: edits.current !== sent.current || latest.current.version !== latest.current.fileRevision };
      } finally {
        publishing = false;
        schedule(tick);
      }
    });
    schedule(0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      unregister();
    };
  }, [file, shared.directory, shared.path]);

  return <div className="pg-live-editor" ref={shell}>
    {issue && <p className="pg-live-issue" role="alert">{issue === "conflict"
      ? (zh ? "同一处有重叠修改。请下载当前副本，再重新打开公共文件。" : "Edits overlap. Download your current copy, then reopen the public file.")
      : (zh ? "实时同步连接中断，正在重试。请暂留编辑窗口。" : "Live synchronization disconnected. Reconnecting. Keep this editor open.")}</p>}
    {!ready && !issue ? <div className="pg-loading">{zh ? "正在加入共同编辑…" : "Connecting to live editing…"}</div> :
      <Editor
        file={document.file} liveRevision={document.displayVersion}
        registerSave={(save) => {
          saver.current = save;
          const unregister = current.current.registerSave(save);
          return () => {
            if (saver.current === save) saver.current = undefined;
            unregister();
          };
        }}
        onSaveRequest={props.onSaveRequest}
        onDirty={() => update.current()}
      />}
  </div>;
}
