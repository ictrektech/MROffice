import { useEffect, useRef, useState } from "react";
import { browserDownloadHost } from "@mrnote/core";
import { vosRequest } from "./vos";

type Directory = { id: string; name: string; writable: boolean };
type Entry = { name: string; folder: boolean; size: number };
export type SharedFile = { directory: string; path: string; revision: string; session: string };
export type SharedLocation = Pick<SharedFile, "directory" | "path">;
type Presence = { people: Array<{ name: string; state: "open" | "editing" }>; revision: string | null; writable: boolean };
const endpoint = `${import.meta.env.BASE_URL}api/shared`;

const query = ({ directory, path }: SharedLocation) => new URLSearchParams({ directory, path });

export async function readSharedFile(location: SharedLocation, signal?: AbortSignal) {
  const response = await vosRequest(`${endpoint}/file?${query(location)}`, { signal });
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { bytes, revision: response.headers.get("x-file-revision")!, writable: response.headers.get("x-file-writable") === "true" };
}

export async function createSharedFile(location: SharedLocation, bytes: Blob, signal: AbortSignal): Promise<{ revision: string }> {
  return (await vosRequest(`${endpoint}/file?${query(location)}`, {
    method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes, signal,
  })).json();
}

export async function saveSharedFile(file: SharedFile, bytes: Blob, liveVersion?: string): Promise<{ revision: string }> {
  return (await vosRequest(`${endpoint}/file?${query(file)}`, {
    method: "PUT", headers: { "if-match": file.revision, "content-type": "application/octet-stream", ...(liveVersion ? { "x-live-version": liveVersion } : {}) }, body: bytes,
  })).json();
}

function presence(file: SharedFile, state: "open" | "editing" | "closed", signal?: AbortSignal): Promise<Presence> {
  return vosRequest(`${endpoint}/presence?${query(file)}`, {
    method: "POST", headers: { "content-type": "application/json" }, signal,
    body: JSON.stringify({ session: file.session, state }),
    keepalive: state === "closed",
  }).then((response) => response.json());
}

export function SharedPresence({ file, dirty, zh, reload, copy }: {
  file: SharedFile; dirty: boolean; zh: boolean; reload: () => void; copy: () => void;
}) {
  const [value, setValue] = useState<Presence>();
  const [disconnected, setDisconnected] = useState(false);
  const current = useRef(file);
  current.current = file;

  useEffect(() => {
    const joined = current.current;
    return () => { void presence(joined, "closed").catch(() => {}); };
  }, [file.session]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await presence(current.current, dirty ? "editing" : "open", controller.signal);
        if (!controller.signal.aborted) {
          setValue(next);
          setDisconnected(false);
        }
      } catch {
        if (!controller.signal.aborted) setDisconnected(true);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, 2500);
      }
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [dirty, file.session]);


  return <div className="pg-shared-presence">
    <span className="pg-live-label">{zh ? "共同编辑" : "Live editing"}</span>
    <span className="pg-shared-filename" title={file.path}>{file.path.split("/").at(-1)}</span>
    {disconnected ? <span>{zh ? "编辑状态暂不可用" : "Editing status unavailable"}</span> : value?.people.length ? (
      <span>{value.people.map(({ name, state }) => state === "editing"
        ? (zh ? `${name} 正在编辑` : `${name} is editing`)
        : (zh ? `${name} 已打开` : `${name} has opened the file`)).join(" · ")}</span>
    ) : <span>{zh ? "暂无其他用户打开" : "No one else has this file open"}</span>}
    {value?.writable === false && <span>{zh ? "目录已改为只读" : "Directory access is now read-only"}</span>}
    <button type="button" onClick={reload}>{zh ? "重新打开" : "Reopen"}</button>
    <button type="button" onClick={copy}>{zh ? "下载当前副本" : "Download current copy"}</button>
  </div>;
}

export function VosShared({ zh, close, open, destination }: {
  zh: boolean;
  close: () => void;
  open: (location: SharedLocation, name: string, signal: AbortSignal) => Promise<void>;
  destination?: { name: string; save: (location: SharedLocation, signal: AbortSignal) => Promise<void> };
}) {
  const t = (cn: string, en: string) => zh ? cn : en;
  const [name, setName] = useState(destination?.name ?? "");
  const [directories, setDirectories] = useState<Directory[]>([]);
  const [directory, setDirectory] = useState("");
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const fileRequest = useRef<AbortController | null>(null);
  const selected = directories.find((entry) => entry.id === directory);

  useEffect(() => {
    const controller = new AbortController();
    void vosRequest(endpoint, { signal: controller.signal }).then((result) => result.json()).then(({ directories }) => {
      const choices: Directory[] = destination ? directories.filter((entry: Directory) => entry.writable) : directories;
      setDirectories(choices);
      setDirectory(choices[0]?.id ?? "");
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(String(cause));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); fileRequest.current?.abort(); };
  }, [destination]);

  useEffect(() => {
    if (!directory) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setEntries([]);
    void vosRequest(`${endpoint}/entries?${query({ directory, path })}`, { signal: controller.signal })
      .then((result) => result.json()).then(({ entries }) => setEntries(entries))
      .catch((cause) => { if (!controller.signal.aborted) setError(String(cause)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [directory, path]);

  async function choose(entry: Entry, entryPath: string) {
    const controller = new AbortController();
    fileRequest.current = controller;
    setOpening(true);
    setError("");
    try {
      if (selected?.writable) await open({ directory, path: entryPath }, entry.name, controller.signal);
      else {
        const { bytes } = await readSharedFile({ directory, path: entryPath }, controller.signal);
        await browserDownloadHost.saveFile({ name: entry.name, type: "application/octet-stream", data: new Blob([bytes as BlobPart]) });
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(String(cause));
    } finally {
      if (!controller.signal.aborted) setOpening(false);
      fileRequest.current = null;
    }
  }

  async function save() {
    if (!destination || !selected?.writable || opening) return;
    const fileName = name.trim();
    if (!fileName || /[\/\\]/.test(fileName)) {
      setError(t("请输入不含路径的文件名。", "Enter a file name without a folder path."));
      return;
    }
    const controller = new AbortController();
    fileRequest.current = controller;
    setOpening(true);
    setError("");
    try {
      await destination.save({ directory, path: [path, fileName].filter(Boolean).join("/") }, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError((cause as { status?: number }).status === 409
          ? t("此目录已有同名文件，请使用其他文件名。", "A file with that name already exists. Choose another name.")
          : String(cause));
      }
    } finally {
      if (!controller.signal.aborted) setOpening(false);
      fileRequest.current = null;
    }
  }

  const heading = destination ? t("保存到公共目录", "Save to public directory") : t("公共文件", "Public files");
  return <aside className="pg-writing pg-shared" aria-label={heading}>
    <header className="pg-writing-header">
      <h2>{heading}</h2>
      <button type="button" className="pg-panel-close" onClick={close} aria-label={t("关闭公共文件", "Close public files")}>×</button>
    </header>
    {directories.length > 0 && <label>{t("公共目录", "Public directory")}
      <select value={directory} disabled={opening} onChange={(event) => { setDirectory(event.target.value); setPath(""); }}>
        {directories.map((item) => <option key={item.id} value={item.id}>{item.name}{!item.writable ? t("（只读）", " (read-only)") : ""}</option>)}
      </select>
    </label>}
    {path && <button type="button" className="pg-shared-up" disabled={loading || opening} onClick={() => setPath(path.split("/").slice(0, -1).join("/"))}>
      {t("上一级", "Parent folder")} <span dir="auto">{path}</span>
    </button>}
    {loading && <p role="status">{t("正在加载…", "Loading…")}</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !directory && <p>{t("当前账号没有可访问的公共目录。", "Your account has no accessible public directories.")}</p>}
    {!loading && !error && directory && !entries.length && <p>{t("此目录没有可打开的文件。", "No supported files in this folder.")}</p>}
    {entries.some((entry) => !destination || entry.folder) && <ul className="pg-shared-list">
      {entries.filter((entry) => !destination || entry.folder).map((entry) => {
        const entryPath = [path, entry.name].filter(Boolean).join("/");
        return <li key={entry.name}>
          <button type="button" disabled={opening || (!entry.folder && entry.size > 2 * 1024 * 1024)}
            onClick={() => entry.folder ? setPath(entryPath) : void choose(entry, entryPath)}>
            <span dir="auto">{entry.name}</span>
            <small>{entry.folder ? t("文件夹", "Folder") : selected?.writable ? t("打开", "Open") : t("下载", "Download")}</small>
          </button>
        </li>;
      })}
    </ul>}
    {destination && selected && <form className="pg-shared-destination" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label>{t("文件名", "File name")}
        <input value={name} onChange={(event) => setName(event.target.value)} required disabled={opening} />
      </label>
      <button className="pg-panel-primary" disabled={opening || loading || !name.trim()}>{t("保存", "Save")}</button>
    </form>}
  </aside>;
}
