import { useEffect, useRef, useState } from "react";
import { browserDownloadHost, type LocalFile } from "@mrnote/core";
import { writingRequest as writing, type DraftReference } from "./vos";

const workflows = {
  "patent-disclosure": ["专利交底书", "Invention disclosure"],
  "patent-application": ["专利申请文件", "Patent application"],
  "patent-oa": ["审查意见答复", "Office action response"],
  "patent-docket": ["专利全流程", "Patent drafting workflow"],
  "software-copyright": ["软件著作权", "Software copyright"],
} as const;
type Skill = keyof typeof workflows;
type Session = { id: string; title: string; skill: Skill };
type Draft = { updated_at: number; title: string; blocks: Array<{ heading: string; text: string }> };
type Output = { path: string; size: number };
type StreamEvent = { type: string; text?: string; message?: string };
const json = (method: string, value: unknown): RequestInit => ({
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(value),
});

async function readEvents(stream: Response, onEvent: (event: StreamEvent) => void) {
  if (!stream.body) throw new Error("Missing writing stream");
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, separator.index);
        buffer = buffer.slice(separator.index + separator[0].length);
        const payload = event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
        if (!payload || payload === "[DONE]") continue;
        const update: StreamEvent = JSON.parse(payload);
        if (update.type === "error" || update.type === "stop") throw new Error(update.message || "Writing request failed");
        if (update.type === "done") finished = true;
        onEvent(update);
      }
    }
    if (!finished) throw new Error("The writing stream ended before the draft was ready.");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function VosWriting({ locale, open, close }: {
  locale: string;
  open: (file: Pick<LocalFile, "name" | "bytes">, draft: DraftReference) => void;
  close: () => void;
}) {
  const zh = locale.startsWith("zh");
  const t = (cn: string, en: string) => zh ? cn : en;
  const [models, setModels] = useState<Array<{ id: string; name: string }>>([]);
  const [model, setModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [skill, setSkill] = useState<Skill>("patent-disclosure");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [session, setSession] = useState<Session>();
  const [draft, setDraft] = useState<Draft>();
  const [outputs, setOutputs] = useState<Output[]>([]);
  const [prompt, setPrompt] = useState("");
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void writing("/sessions", { signal: controller.signal }).then((r) => r.json()).then(({ sessions }) => {
      setSessions(sessions.filter((item: Session) => Object.hasOwn(workflows, item.skill)));
    }).catch((cause) => { if (!controller.signal.aborted) setError(String(cause)); });
    void writing("/models", { signal: controller.signal }).then((r) => r.json()).then((catalog) => {
      setModels(catalog.models);
      setModel(catalog.selected);
    }).catch((cause) => { if (!controller.signal.aborted) setModelError(String(cause)); });
    return () => {
      controller.abort();
      operation.current?.abort();
    };
  }, []);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    try {
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(String(cause));
    } finally {
      operation.current = null;
      setBusy(false);
    }
  }

  async function load(active: Session, signal: AbortSignal) {
    const [newDraft, newOutputs] = await Promise.all([
      writing(`/sessions/${active.id}/draft`, { signal }).then((r) => r.json()),
      writing(`/sessions/${active.id}/files`, { signal }).then((r) => r.json()),
    ]);
    setDraft(newDraft);
    setOutputs(newOutputs.files.filter(({ path }: Output) => path.startsWith("outputs/")));
    setSession(active);
  }

  function start() {
    return run(async (signal) => {
      const title = workflows[skill][zh ? 0 : 1];
      const created: Session = await (await writing("/sessions", { ...json("POST", { title, skill }), signal })).json();
      setSessions((old) => [created, ...old]);
      await load(created, signal);
    });
  }

  async function download(output: Output, signal: AbortSignal) {
    if (!session) return;
    const path = output.path.split("/").map(encodeURIComponent).join("/");
    const response = await writing(`/sessions/${session.id}/files/${path}`, { signal });
    await browserDownloadHost.saveFile({
      name: output.path.split("/").at(-1)!, type: "application/octet-stream", data: await response.blob(),
    });
  }

  function openDraft() {
    if (!session || !draft?.blocks.length) return;
    const content = draft.blocks.map(({ heading, text }) => [heading && `## ${heading}`, text].filter(Boolean).join("\n\n")).join("\n\n");
    open({ name: `${draft.title.replace(/[\\/:*?"<>|]/g, "-") || "Draft"}.md`, bytes: new TextEncoder().encode(content) }, { session: session.id, updated_at: draft.updated_at });
  }

  return <aside className="pg-writing" aria-label={t("专利与软著写作", "Patent and copyright drafting")}>
    <header className="pg-writing-header">
      <h2>{t("专利与软著", "Patents & copyright")}</h2>
      <button type="button" className="pg-panel-close" onClick={close} aria-label={t("关闭写作侧栏", "Close drafting panel")}>×</button>
    </header>
    <div className="pg-writing-controls">
      <label>{t("V-Scheduler 模型", "V-Scheduler model")}
        <select value={model} disabled={busy || !models.length} onChange={(event) => {
          const value = event.target.value;
          void run(async (signal) => {
            const result = await writing("/model", { ...json("PUT", { model: value }), signal }).then((r) => r.json());
            setModel(result.selected);
          });
        }}>
          {!models.length && <option value="">{t("没有可用的聊天模型", "No chat model available")}</option>}
          {models.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label>{t("写作流程", "Writing workflow")}
        <select value={skill} onChange={(event) => setSkill(event.target.value as Skill)} disabled={busy} aria-label={t("写作流程", "Writing workflow")}>
          {Object.entries(workflows).map(([key, label]) => <option key={key} value={key}>{label[zh ? 0 : 1]}</option>)}
        </select>
      </label>
      <button type="button" className="pg-panel-primary" disabled={busy} onClick={() => void start()}>{t("新建写作项目", "New drafting project")}</button>
      {sessions.length > 0 && <label>{t("已有项目", "Existing projects")}
        <select aria-label={t("已有写作项目", "Existing drafting projects")} value={session?.id ?? ""} disabled={busy} onChange={(event) => {
          const selected = sessions.find((item) => item.id === event.target.value);
          if (selected) void run((signal) => load(selected, signal));
        }}>
          <option value="" disabled>{t("打开已有项目", "Open existing project")}</option>
          {sessions.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>}
    </div>
    {session && <div className="pg-writing-session">
      <h3>{session.title}</h3>
      <label>{t("上传材料（软著可上传源码 ZIP）", "Upload materials (source ZIP for software copyright)")}
        <input type="file" multiple disabled={busy} onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void run(async (signal) => {
            for (const file of files) await writing(`/sessions/${session.id}/materials?name=${encodeURIComponent(file.name)}`, {
              method: "POST", body: file, signal,
            });
            setProgress(files.map((file) => file.name).join(" · "));
          });
        }} />
      </label>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!prompt.trim()) return;
        void run(async (signal) => {
          setProgress("");
          const stream = await writing(`/sessions/${session.id}/chat`, {
            ...json("POST", { prompt: prompt.trim(), autosave: false, language: locale }), signal,
          });
          await readEvents(stream, (event) => {
            if (event.type === "delta" && event.text) setProgress((before) => (before + event.text).slice(-40000));
          });
          await load(session, signal);
          setPrompt("");
        });
      }}>
        <label>{t("写作要求", "Drafting instructions")}
          <textarea aria-label={t("写作要求", "Drafting instructions")} value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={busy} />
        </label>
        <div className="pg-panel-actions">
          <button className="pg-panel-primary" disabled={busy || !model || !prompt.trim()}>{t("生成或修订", "Generate or revise")}</button>
          {busy && <button type="button" onClick={() => operation.current?.abort()}>{t("取消请求", "Cancel request")}</button>}
        </div>
      </form>
      <button type="button" disabled={!draft?.blocks.length || busy} onClick={openDraft}>{t("在文档编辑器打开草稿", "Open draft in editor")}</button>
      <button type="button" disabled={busy} onClick={() => {
        if (!window.confirm(t("永久删除该写作项目及材料？", "Permanently delete this drafting project and its materials?"))) return;
        void run(async (signal) => {
          await writing(`/sessions/${session.id}`, { method: "DELETE", signal });
          setSessions((old) => old.filter((item) => item.id !== session.id));
          setSession(undefined);
          setDraft(undefined);
          setOutputs([]);
          setProgress("");
          setPrompt("");
        });
      }}>{t("删除写作项目", "Delete drafting project")}</button>
      {session.skill === "software-copyright" && <button type="button" disabled={busy} onClick={() => void run(async (signal) => {
        await writing(`/sessions/${session.id}/rebuild-final`, { method: "POST", signal });
        await load(session, signal);
      })}>{t("重建软著正式文件", "Rebuild copyright deliverables")}</button>}
      {outputs.map((output) => <button type="button" disabled={busy} key={output.path} onClick={() => void run((signal) => download(output, signal))}>{output.path.split("/").at(-1)}</button>)}
    </div>}
    {busy && <p role="status">{t("正在处理…", "Working…")}</p>}
    {modelError && <p role="alert">{modelError}</p>}
    {error && <p role="alert">{error}</p>}
    {progress && <pre>{progress}</pre>}
  </aside>;
}
