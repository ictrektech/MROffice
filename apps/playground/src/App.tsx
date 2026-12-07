/*!
 * MR Office - https://mroffice.ai
 * Copyright (C) 2026 MRNote. SPDX-License-Identifier: AGPL-3.0-only
 * Licensed under the GNU AGPL v3 with the additional terms in NOTICE.md.
 */
// The playground: open a file from this computer, edit it in its editor, and
// save it back as a download. No account and no server: everything stays in
// this browser tab. Inside the desktop app (apps/desktop) the same page opens
// files from the computer and Save writes them back where they came from
// (./desktop.ts).
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { DESKTOP_DOWNLOAD_URL, EDITOR_LOCALES, EditorHostProvider, WEB_APP_URL, browserDownloadHost, noteDesktopFeature, type EditorDefinition, type EditorProps, type LocalFile, type SavedFile } from "@mrnote/core";

import { useToast } from "@mrnote/core/web/hooks/use-toast.ts";

import { clearVosToken, projectRequest, writingRequest, vosMode, vosPlatform, type DraftReference, type Project } from "./vos";
import { VosHelp } from "./VosHelp";
import { createSharedFile, readSharedFile, SharedPresence, VosShared, type SharedFile, type SharedLocation } from "./VosShared";
import { LiveSharedEditor, type SharedSave } from "./LiveSharedEditor";
import { VosWriting } from "./VosWriting";
import { desktopBridge, refusedMessage } from "./desktop";
import { EDITOR_LOADERS, type EditorId } from "./editors.generated";

/** The desktop app's bridge, when the page runs in it. */
const DESKTOP = desktopBridge();

interface OpenTab {
  readonly file: LocalFile;
  readonly editor: EditorId;
  dirty: boolean;
  /** In the desktop app: the file on the computer that Save writes to. */
  readonly handle?: string | null;
  /** The name of that file, when it is not the one the tab opened with. */
  readonly title?: string;
  readonly project?: Project;
  readonly draft?: DraftReference;
  readonly shared?: SharedFile;
}

const LOCALE_KEY = vosMode ? "mroffice-vos:language" : "mrnote-editors:locale";
const FOLLOW_VOS = "vos";
function initialLocale(): string {
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (saved && (EDITOR_LOCALES.includes(saved) || (vosMode && saved === FOLLOW_VOS))) return saved;
  } catch {
    // storage unavailable
  }
  return vosMode ? FOLLOW_VOS : resolveLocale(navigator.language);
}

function resolveLocale(browser: string): string {
  if (EDITOR_LOCALES.includes(browser)) return browser;
  const base = browser.split("-")[0];
  return EDITOR_LOCALES.includes(base) ? base : "en";
}

const BANNER_KEY = "mrnote-editors:desktop-banner";
/** Office's and PDF's own formats the desktop app opens (the editors here do not). */
const DESKTOP_FORMATS = /\.(docx?|dotx|xlsx?|xlsm|xltx|pptx?|potx|ppsx)$/i;

/** An editor's code is a few chunks the host serves; a host can answer one
 * of them with a passing error (the live demo's static host: an occasional
 * 503). The load is retried a few times before it is reported, and a failed
 * load is not kept, so the next press tries again instead of doing nothing. */
const LOAD_RETRY_DELAYS_MS = [400, 1200, 3000];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function loadWithRetry(id: EditorId): Promise<EditorDefinition> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await EDITOR_LOADERS[id].load();
    } catch (error) {
      if (attempt >= LOAD_RETRY_DELAYS_MS.length) throw error;
      await wait(LOAD_RETRY_DELAYS_MS[attempt]);
    }
  }
}
const definitions = new Map<EditorId, Promise<EditorDefinition>>();
function loadDefinition(id: EditorId): Promise<EditorDefinition> {
  let definition = definitions.get(id);
  if (!definition) {
    definition = loadWithRetry(id);
    definitions.set(id, definition);
    definition.catch(() => {
      if (definitions.get(id) === definition) definitions.delete(id);
      components.delete(id);
    });
  }
  return definition;
}

const components = new Map<EditorId, ComponentType<EditorProps>>();
function editorComponent(id: EditorId): ComponentType<EditorProps> {
  let component = components.get(id);
  if (!component) {
    component = lazy(async () => ({ default: (await loadDefinition(id)).Component }));
    components.set(id, component);
  }
  return component;
}

/** Every editor that opens a file of this name, the one it opens in first:
 * a file several editors take (.html, .md, .txt) opens in the editor of its
 * kind before the code editor, which takes every text file. */
function editorsFor(name: string): EditorId[] {
  const lower = name.toLowerCase();
  const all = (Object.entries(EDITOR_LOADERS) as [EditorId, (typeof EDITOR_LOADERS)[EditorId]][])
    .filter(([, entry]) => entry.extensions.some((extension) => lower.endsWith(extension)))
    .map(([id]) => id);
  return [...all.filter((id) => id !== "code"), ...all.filter((id) => id === "code")];
}

let sequence = 0;
const nextId = () => `${Date.now().toString(36)}-${(sequence += 1)}`;

export function App() {
  const [language, setLanguage] = useState(initialLocale);
  const [platformLocale, setPlatformLocale] = useState(navigator.language);
  const locale = language === FOLLOW_VOS ? resolveLocale(platformLocale) : language;
  const zh = locale.startsWith("zh");
  const [helpShown, setHelpShown] = useState(false);
  const [sharedDestination, setSharedDestination] = useState<{ name: string; save: (location: SharedLocation, signal: AbortSignal) => Promise<void> }>();
  const [sharedShown, setSharedShown] = useState(false);
  const [writingShown, setWritingShown] = useState(false);
  const [projectsShown, setProjectsShown] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [alternative, setAlternative] = useState<{ file: LocalFile; editor: EditorId } | null>(null);
  type Link = { label: string; href: string };
  const [noticeLink, setNoticeLink] = useState<{ action: Link; secondary?: Link } | null>(null);
  const desktopNoticeAt = useRef(0);
  const [bannerShown, setBannerShown] = useState(() => {
    try {
      return localStorage.getItem(BANNER_KEY) !== "hidden";
    } catch {
      return true;
    }
  });
  // The editors' messages come here; one about a feature of the MR Note
  // desktop app carries where to get it.
  const host = useMemo(
    () => ({
      ...browserDownloadHost,
      notify({ title, description, action, secondary }: { title?: string; description?: string; action?: Link; secondary?: Link }) {
        if (action) desktopNoticeAt.current = Date.now();
        setAlternative(null);
        setNoticeLink(action ? { action, secondary } : null);
        setNotice([title, description].filter(Boolean).join(" — "));
      },
    }),
    [],
  );

  // The editors' own toasts (a failed insert, a finished export, why a
  // command did not run): MR Note draws them in its app shell; here they go
  // to the notice bar.
  const { toasts } = useToast();
  const shownToast = useRef<string | null>(null);
  useEffect(() => {
    const latest = toasts.find((toast) => toast.open !== false);
    if (!latest || shownToast.current === latest.id) return;
    shownToast.current = latest.id;
    const text = [latest.title, latest.description].filter((part) => typeof part === "string" && part.trim()).join(" — ");
    if (!text) return;
    // the failure that follows "this is in the desktop app" says nothing more
    if (latest.variant === "destructive" && Date.now() - desktopNoticeAt.current < 3000) return;
    setAlternative(null);
    setNoticeLink(null);
    setNotice(text);
  }, [toasts]);

  // Ctrl/Cmd+F opens the open editor's own search where it has one (in MR
  // Note the window's title bar does)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.key === "f" || event.key === "F") || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const button = document.querySelector<HTMLElement>('.pg-editor:not([hidden]) [data-testid$="command-search-open"]');
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      button.click();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const savingShared = useRef(new Set<string>());
  const sharedSavers = useRef(new Map<string, SharedSave>());
  const savers = useRef(new Map<string, () => Promise<SavedFile> | SavedFile>());
  const input = useRef<HTMLInputElement>(null);
  const diskImportGeneration = useRef(0);
  const tabsNow = useRef(tabs);
  tabsNow.current = tabs;
  const activeNow = useRef(active);
  activeNow.current = active;

  useEffect(() => {
    try {
      localStorage.setItem(LOCALE_KEY, language);
    } catch {
      // storage unavailable
    }
    document.documentElement.lang = locale;
  }, [language, locale]);

  useEffect(() => {
    if (!vosMode) return;
    let disposed = false;
    let receivedLocale = false;
    let offLocale: (() => void) | undefined;
    let offUser: (() => void) | undefined;
    let timer: number | undefined;
    const start = (until: number) => {
      const platform = vosPlatform();
      if (!platform) {
        if (Date.now() < until) timer = window.setTimeout(() => start(until), 50);
        return;
      }
      offLocale = platform.broadcast?.on("locale-change", ({ locale }) => {
        if (locale) {
          receivedLocale = true;
          setPlatformLocale(locale);
        }
      });
      offUser = platform.broadcast?.on("user-change", () => {
        clearVosToken();
        diskImportGeneration.current += 1;
        setTabs([]);
        setActive(null);
        setProjects([]);
        setProjectsShown(false);
        setWritingShown(false);
        setSharedShown(false);
        setSharedDestination(undefined);
        setAlternative(null);
        setNotice(null);
        setNoticeLink(null);
        savers.current.clear();
        sharedSavers.current.clear();
      });
      const initialState = platform.getState?.() ?? platform.getLocale?.() ?? platform.platform?.getLocale?.();
      void initialState?.then(({ locale }) => {
        if (!disposed && !receivedLocale && locale) setPlatformLocale(locale);
      }).catch(() => {});
    };
    start(Date.now() + 8000);
    return () => {
      disposed = true;
      clearTimeout(timer);
      offLocale?.();
      offUser?.();
    };
  }, []);

  const openFile = useCallback((file: LocalFile, chosen?: EditorId, handle?: string | null, project?: Project, draft?: DraftReference, shared?: SharedFile) => {
    const editors = editorsFor(file.name);
    const editor = chosen ?? editors[0];
    if (!editor) {
      if (DESKTOP_FORMATS.test(file.name)) noteDesktopFeature(`Opening ${file.name}`);
      else setNotice(`No editor here opens ${file.name}.`);
      return;
    }
    setTabs((current) => [...current, { file, editor, dirty: false, handle: handle ?? null, project, draft, shared }]);
    setActive(file.id);
    const other = shared ? undefined : editors.find((id) => id !== editor);
    // (the other editor's tab saves through the Save dialog: it may write another kind of file)
    setAlternative(other ? { file: { ...file, id: nextId() }, editor: other } : null);
    setNoticeLink(null);
    setNotice(other ? `Opened ${file.name} in the ${EDITOR_LOADERS[editor].label} editor.` : null);
  }, []);

  const openFromDisk = useCallback(
    async (list: FileList | readonly File[] | null) => {
      const generation = diskImportGeneration.current;
      for (const picked of Array.from(list ?? [])) {
        try {
          if (vosMode && /\.docx$/i.test(picked.name)) {
            setNoticeLink(null);
            setAlternative(null);
            setNotice(zh ? "正在导入 Word 文档…" : "Importing the Word document…");
            const { importWordDocument } = await import("@mrnote/docs/web/lib/document-import/wordImport");
            const imported = await importWordDocument(picked);
            if (generation !== diskImportGeneration.current) return;
            openFile({ id: nextId(), ...imported }, "docs");
            setNotice(zh
              ? "Word 文档已导入为可编辑的副本。保存格式为 .mrdoc，复杂版式可能有差异。"
              : "Word document imported as an editable copy. It saves as .mrdoc. Complex formatting may differ.");
          } else {
            const bytes = new Uint8Array(await picked.arrayBuffer());
            if (generation !== diskImportGeneration.current) return;
            openFile({ id: nextId(), name: picked.name, bytes });
          }
        } catch (error) {
          if (generation !== diskImportGeneration.current) return;
          if (error instanceof Error && error.message === "size") {
            setNotice(zh ? "Word 文档或导入后的内容超出大小限制。" : "The Word file or its imported content exceeds the size limit.");
          } else if (error instanceof Error && error.message === "timeout") {
            setNotice(zh ? "Word 文档导入超时。" : "Word import timed out.");
          } else {
            setNotice(zh ? "无法读取此文件。请检查它是否损坏或加密。" : "Unable to read this file. It may be damaged or encrypted.");
          }
        }
      }
    },
    [openFile, zh],
  );

  const newFile = useCallback(
    async (id: EditorId) => {
      let definition: EditorDefinition;
      try {
        definition = await loadDefinition(id);
      } catch {
        setNoticeLink(null);
        setNotice(`The ${EDITOR_LOADERS[id].label} editor could not be loaded (the network or the host did not answer). Press it again, or reload the page.`);
        return;
      }
      const created = definition.newFile?.();
      if (created) openFile({ id: nextId(), ...created });
    },
    [openFile],
  );

  const save = useCallback(async (tabId: string | null, saveAs = false) => {
    if (!tabId) return;
    const beforeSave = tabsNow.current.find((entry) => entry.file.id === tabId);
    const sharedSave = Boolean(beforeSave?.shared);
    if (savingShared.current.has(tabId)) return;
    const saver = savers.current.get(tabId);
    if (!saver) {
      setNotice("This editor has nothing to save yet.");
      return;
    }
    if (sharedSave) savingShared.current.add(tabId);
    try {
      if (beforeSave?.shared) {
        const handle = sharedSavers.current.get(tabId);
        if (!handle) throw new Error(zh ? "共同编辑正在连接。" : "Connecting to live editing.");
        const stored = await handle();
        setTabs((current) => current.map((entry) => entry.file.id === tabId && entry.shared
          ? { ...entry, dirty: stored.dirty, shared: { ...entry.shared, revision: stored.revision } }
          : entry));
        setNotice(zh ? "已保存到公共目录。" : "Saved to the public directory.");
        return;
      }
      const saved = await saver();
      if (DESKTOP) {
        const tab = tabsNow.current.find((entry) => entry.file.id === tabId);
        const bytes = saved.bytes instanceof Blob ? new Uint8Array(await saved.bytes.arrayBuffer()) : saved.bytes;
        const result = await DESKTOP.saveFile({ handle: tab?.handle ?? null, name: saved.name, bytes, saveAs });
        if (!result) return;
        setTabs((current) => current.map((entry) => (entry.file.id === tabId ? { ...entry, dirty: false, handle: result.handle, title: result.name } : entry)));
        setAlternative(null);
        setNoticeLink(null);
        setNotice(result.written ? `Saved ${result.name}.` : `${result.name} has no changes to write.`);
        return;
      }
      const data = saved.bytes instanceof Blob ? saved.bytes : new Blob([saved.bytes as BlobPart], { type: saved.type });
      if (vosMode) {
        const tab = tabsNow.current.find((entry) => entry.file.id === tabId);
        if (tab?.draft) {
          const draft = tab.draft;
          const { documentMarkdown, parseMrdoc } = await import("../../mcp/src/formats");
          const content = parseMrdoc(new Uint8Array(await data.arrayBuffer()));
          const response = await writingRequest(`/sessions/${draft.session}/draft`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ markdown: documentMarkdown(content.content), updated_at: draft.updated_at }),
          });
          const updated = await response.json();
          setTabs((current) => current.map((entry) => entry.file.id === tabId
            ? { ...entry, dirty: false, draft: { session: draft.session, updated_at: updated.updated_at } }
            : entry));
          setNotice(zh ? "已同步到写作草稿。" : "Changes saved to the drafting project.");
          return;
        }
        const project = tab?.project;
        const path = project ? `/${project.id}` : "";
        const headers = new Headers({ "x-file-name": encodeURIComponent(saved.name) });
        if (project) headers.set("if-match", String(project.revision));
        const response = await projectRequest(path, { method: project ? "PUT" : "POST", headers, body: data });
        const stored: Project = await response.json();
        setTabs((current) => current.map((tab) => tab.file.id === tabId ? { ...tab, dirty: false, title: stored.name, project: stored } : tab));
        setProjects((current) => [stored, ...current.filter((entry) => entry.id !== stored.id)]);
        setAlternative(null);
        setNoticeLink(null);
        setNotice(zh ? `已保存 ${stored.name}` : `Saved ${stored.name} to VOS.`);
        return;
      }
      await browserDownloadHost.saveFile({ name: saved.name, type: saved.type, data });
      setTabs((current) => current.map((tab) => (tab.file.id === tabId ? { ...tab, dirty: false } : tab)));
      setAlternative(null);
      setNoticeLink(null);
      setNotice(`Saved ${saved.name} to your downloads.`);
    } catch (error) {
      setNotice(zh && sharedSave && (error as { status?: number }).status === 409
        ? "公共文件已有新版本。可先下载当前副本，再重新打开文件。"
        : error instanceof Error ? error.message : String(error));
    } finally {
      if (sharedSave) savingShared.current.delete(tabId);
    }
  }, [zh]);

  const close = useCallback((tabId: string) => {
    // the desktop app asks before unsaved changes are closed away
    const closing = tabsNow.current.find((tab) => tab.file.id === tabId);
    if ((DESKTOP || vosMode) && closing?.dirty && !window.confirm(`${closing.title ?? closing.file.name} has unsaved changes. Close it without saving?`)) return;
    savers.current.delete(tabId);
    sharedSavers.current.delete(tabId);
    setTabs((current) => {
      const next = current.filter((tab) => tab.file.id !== tabId);
      setActive((was) => (was === tabId ? next[next.length - 1]?.file.id ?? null : was));
      return next;
    });
  }, []);

  // The desktop app: the files it was given, now and whenever more arrive,
  // and its menu's commands.
  useEffect(() => {
    if (!DESKTOP) return;
    const desktop = DESKTOP;
    const run = (command: string) => {
      if (command === "save") void save(activeNow.current);
      else if (command === "save-as") void save(activeNow.current, true);
      else if (command.startsWith("new:") && command.slice(4) in EDITOR_LOADERS) void newFile(command.slice(4) as EditorId);
    };
    const take = async () => {
      // (taken once: whatever arrives is opened, even across a remount)
      const waiting = await desktop.takeOpenFiles();
      for (const file of waiting.files) openFile({ id: nextId(), name: file.name, bytes: file.bytes }, undefined, file.handle);
      const refused = refusedMessage(waiting.refused);
      if (refused) setNotice(refused);
      waiting.commands.forEach(run);
    };
    void take();
    const stopFiles = desktop.onFilesWaiting(() => void take());
    const stopCommands = desktop.onCommand(run);
    return () => {
      stopFiles();
      stopCommands();
    };
  }, [newFile, openFile, save]);

  // The desktop app: unsaved changes keep the window from closing until the
  // person says so, and show in its title.
  const unsaved = tabs.some((tab) => tab.dirty);
  useEffect(() => {
    if (!DESKTOP && !vosMode) return;
    DESKTOP?.setEdited(unsaved);
    if (!unsaved) return;
    const stay = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [unsaved]);
  const activeTab = tabs.find((tab) => tab.file.id === active);
  useEffect(() => {
    if (!DESKTOP) return;
    document.title = activeTab ? `${activeTab.title ?? activeTab.file.name}${activeTab.dirty ? " •" : ""} — MR Office Editors` : "MR Office Editors";
  }, [activeTab]);

  async function showProjects() {
    if (projectsShown) return setProjectsShown(false);
    try {
      const payload = await (await projectRequest()).json();
      setProjects(payload.projects);
      setProjectsShown(true);
    } catch (error) {
      setNotice(String(error));
    }
  }

  async function useProject(project: Project, action: "open" | "download" | "delete") {
    try {
      if (action === "delete") {
        if (tabsNow.current.some((tab) => tab.project?.id === project.id)) {
          throw new Error(zh ? "请先关闭此文档。" : "Close this document before deleting it.");
        }
        if (!window.confirm(zh ? `永久删除 ${project.name}？` : `Permanently delete ${project.name}?`)) return;
        await projectRequest(`/${project.id}`, { method: "DELETE" });
        setProjects((current) => current.filter((item) => item.id !== project.id));
        return;
      }
      if (action === "open") {
        const tab = tabsNow.current.find((entry) => entry.project?.id === project.id);
        if (tab) {
          setActive(tab.file.id);
          setProjectsShown(false);
          return;
        }
      }
      const file = await projectRequest(`/${project.id}/download`);
      const current = {
        ...project,
        name: decodeURIComponent(file.headers.get("x-file-name") ?? encodeURIComponent(project.name)),
        revision: Number(file.headers.get("x-project-revision") ?? project.revision),
      };
      if (action === "download") {
        await browserDownloadHost.saveFile({ name: current.name, type: "application/octet-stream", data: await file.blob() });
      } else {
        openFile({ id: nextId(), name: current.name, bytes: new Uint8Array(await file.arrayBuffer()) }, undefined, null, current);
        setProjectsShown(false);
      }
    } catch (error) {
      setNotice(String(error));
    }
  }

  async function chooseSharedDestination(tabId: string) {
    try {
      const initial = await savers.current.get(tabId)?.();
      if (!initial) return;
      const extension = initial.name.match(/\.[^.]+$/)?.[0];
      if (!extension) throw new Error(zh ? "文件需要扩展名。" : "This file needs an extension.");
      setWritingShown(false);
      setSharedShown(true);
      setSharedDestination({
        name: initial.name,
        save: async (location, signal) => {
          const saved = await savers.current.get(tabId)?.();
          if (!saved) throw new Error(zh ? "原文件已关闭。" : "The source file is closed.");
          const name = location.path.split("/").at(-1)!;
          if (!name.toLowerCase().endsWith(extension.toLowerCase())) {
            throw new Error(zh ? `请保留 ${extension} 文件扩展名。` : `Keep the ${extension} file extension.`);
          }
          const data = saved.bytes instanceof Blob ? saved.bytes : new Blob([saved.bytes as BlobPart], { type: saved.type });
          const bytes = new Uint8Array(await data.arrayBuffer());
          const { revision } = await createSharedFile(location, data, signal);
          openFile({ id: nextId(), name, bytes }, undefined, null, undefined, undefined,
            { ...location, revision, session: crypto.randomUUID() });
          setSharedDestination(undefined);
          setSharedShown(false);
          setNotice(zh ? "已保存到公共目录。" : "Saved to the public directory.");
        },
      });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  async function openShared(location: Pick<SharedFile, "directory" | "path">, name: string, signal?: AbortSignal, replace?: OpenTab) {
    if (!replace) {
      const existing = tabsNow.current.find(({ shared }) => shared?.directory === location.directory && shared.path === location.path);
      if (existing) {
        setActive(existing.file.id);
        setSharedShown(false);
        return;
      }
    }
    const { bytes, revision, writable } = await readSharedFile(location, signal);
    if (!writable) throw new Error(zh ? "公共目录已改为只读。" : "The public directory is now read-only.");
    const file = { id: nextId(), bytes, name };
    const shared = { ...location, revision, session: crypto.randomUUID() };
    if (replace) {
      if (!tabsNow.current.some((entry) => entry.file.id === replace.file.id)) return;
      setTabs((current) => current.map((entry) => entry.file.id === replace.file.id ? { ...replace, file, shared, dirty: false } : entry));
      setActive(file.id);
    } else {
      openFile(file, undefined, null, undefined, undefined, shared);
      setSharedShown(false);
    }
  }

  async function downloadSharedCopy(tab: OpenTab) {
    try {
      const saved = await savers.current.get(tab.file.id)?.();
      if (!saved) return;
      const data = saved.bytes instanceof Blob ? saved.bytes : new Blob([saved.bytes as BlobPart], { type: saved.type });
      await browserDownloadHost.saveFile({ name: saved.name, type: saved.type, data });
    } catch (error) {
      setNotice(String(error));
    }
  }

  const accept = useMemo(() => Object.values(EDITOR_LOADERS).flatMap((entry) => entry.extensions).concat(vosMode ? [".docx"] : []).join(","), []);

  return (
    <EditorHostProvider host={host} locale={locale} fallback={<div className="pg-loading">Loading…</div>}>
      <div className="pg-shell">
        <header className="pg-bar">
          <a className="pg-brand" href={WEB_APP_URL} target="_blank" rel="noreferrer">
            {vosMode ? <><img className="pg-brand-icon" src={`${import.meta.env.BASE_URL}mroffice.png`} alt="" /> MROffice</> : <>MR Office <span>Editors</span></>}
          </a>
          <div className="pg-actions">
            {(Object.keys(EDITOR_LOADERS) as EditorId[]).map((id) =>
              EDITOR_LOADERS[id].canCreate ? (
                <button key={id} type="button" onClick={() => void newFile(id)}>
                  {zh && vosMode ? ({ docs: "新建文档", sheets: "新建表格", slides: "新建演示文稿", code: "新建代码", pdf: "新建 PDF" } as Record<string, string>)[id] : `New ${EDITOR_LOADERS[id].label}`}
                </button>
              ) : null,
            )}
            <button type="button" onClick={() => (DESKTOP ? void DESKTOP.showOpenDialog() : input.current?.click())}>
              {zh && vosMode ? "打开本地文件…" : "Open…"}
            </button>
            <button type="button" disabled={!active} onClick={() => void save(active)}>
              {zh && vosMode ? "保存" : "Save"}
            </button>
            {vosMode && active && <button type="button" onClick={() => void chooseSharedDestination(active)}>
              {zh ? "保存到公共目录…" : "Save to public directory…"}
            </button>}
            <input ref={input} type="file" multiple hidden accept={accept} onChange={(event) => void openFromDisk(event.target.files).finally(() => (event.target.value = ""))} />
            {vosMode && <button type="button" aria-expanded={projectsShown} onClick={() => void showProjects()}>{zh ? "我的文档" : "My documents"}</button>}
            {vosMode && <button type="button" aria-expanded={sharedShown} onClick={() => { setSharedDestination(undefined); setSharedShown(!sharedShown); setWritingShown(false); }}>{zh ? "公共文件" : "Public files"}</button>}
            {vosMode && <button type="button" aria-expanded={writingShown} onClick={() => { setWritingShown(!writingShown); setSharedShown(false); setSharedDestination(undefined); }}>{zh ? "专利与软著" : "Patents & copyright"}</button>}
            {vosMode && <button type="button" aria-expanded={helpShown} onClick={() => setHelpShown(!helpShown)}>{zh ? "帮助与 API" : "Help & API"}</button>}
            <select aria-label={zh && vosMode ? "语言" : "Language"} value={language} onChange={(event) => setLanguage(event.target.value)}>
              {vosMode && <option value={FOLLOW_VOS}>{zh ? "跟随 VOS" : "Follow VOS"}</option>}
              {EDITOR_LOCALES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </header>
        {helpShown && <VosHelp zh={zh} />}
        {projectsShown && <section className="pg-projects" aria-label={zh ? "我的文档" : "My documents"}>
          {projects.length === 0 && <p>{zh ? "还没有已保存的文档。" : "No saved documents yet."}</p>}
          {projects.map((project) => <div key={project.id}>
            <button type="button" onClick={() => void useProject(project, "open")}>{project.name}</button>
            <button type="button" onClick={() => void useProject(project, "download")}>{zh ? "下载" : "Download"}</button>
            <button type="button" onClick={() => void useProject(project, "delete")}>{zh ? "删除" : "Delete"}</button>
          </div>)}
        </section>}
        {!vosMode && bannerShown ? (
          <div className="pg-banner" role="note">
            {DESKTOP ? (
              <span>
                Install the free <strong>MR Office component</strong> and this app becomes the MR Office desktop app: Word, Excel and PowerPoint files, formulas with functions, charts, SmartArt, saving PDF edits, and AI.
              </span>
            ) : (
              <span>
                Use the <strong>MR Office desktop app</strong> for the full service: Word, Excel and PowerPoint files, formulas with functions, charts, SmartArt and saving PDF edits.
              </span>
            )}
            <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
              {DESKTOP ? "Get the MR Office component (free)" : "Download MR Office (free)"}
            </a>
            <a className="pg-banner-web" href={WEB_APP_URL} target="_blank" rel="noreferrer">
              mroffice.ai
            </a>
            <button
              type="button"
              aria-label="Hide this message"
              onClick={() => {
                setBannerShown(false);
                try {
                  localStorage.setItem(BANNER_KEY, "hidden");
                } catch {
                  // storage unavailable
                }
              }}
            >
              ×
            </button>
          </div>
        ) : null}
        {tabs.length > 0 ? (
          <nav className="pg-tabs" role="tablist">
            {tabs.map((tab) => (
              <div key={tab.file.id} className="pg-tab" data-active={tab.file.id === active || undefined}>
                <button type="button" role="tab" aria-selected={tab.file.id === active} onClick={() => setActive(tab.file.id)}>
                  {tab.title ?? tab.file.name}
                  {tab.dirty ? " •" : ""}
                </button>
                <button type="button" aria-label={`Close ${tab.title ?? tab.file.name}`} onClick={() => close(tab.file.id)}>
                  ×
                </button>
              </div>
            ))}
          </nav>
        ) : null}
        {notice ? (
          <div className="pg-notice" role="status">
            {notice}
            {noticeLink ? (
              <>
                <a className="pg-alt pg-alt-primary" href={noticeLink.action.href} target="_blank" rel="noreferrer">
                  {noticeLink.action.label}
                </a>
                {noticeLink.secondary ? (
                  <a className="pg-alt-secondary" href={noticeLink.secondary.href} target="_blank" rel="noreferrer">
                    {noticeLink.secondary.label}
                  </a>
                ) : null}
              </>
            ) : null}
            {alternative ? (
              <button type="button" className="pg-alt" onClick={() => { const next = alternative; setAlternative(null); openFile(next.file, next.editor); }}>
                Open in the {EDITOR_LOADERS[alternative.editor].label} editor instead
              </button>
            ) : null}
            <button type="button" aria-label="Dismiss" onClick={() => { setNotice(null); setAlternative(null); setNoticeLink(null); }}>
              ×
            </button>
          </div>
        ) : null}
        <main
          className="pg-stage"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const dropped = Array.from(event.dataTransfer.files);
            // in the desktop app, files on the disk open from where they are (Save writes them back)
            if (DESKTOP) void DESKTOP.openDropped(dropped).then((count) => (count ? undefined : openFromDisk(dropped)));
            else void openFromDisk(event.dataTransfer.files);
          }}
        >
          {sharedShown && <VosShared key={sharedDestination ? "save" : "browse"} zh={zh} destination={sharedDestination}
            close={() => { setSharedShown(false); setSharedDestination(undefined); }} open={openShared} />}
          {writingShown && <VosWriting locale={locale} close={() => setWritingShown(false)} open={(file, draft) => openFile({ id: nextId(), ...file }, "docs", null, undefined, draft)} />}
          {tabs.length === 0 ? (
            <div className="pg-empty">
              <h1>{zh && vosMode ? "打开文件或新建文档" : "Open a file, or start a new one"}</h1>
              <p>{vosMode ? (zh ? "文档保存在当前 VOS 账户中，可从我的文档重新打开或下载。" : "Saved documents are available under My documents in your VOS account.") : DESKTOP ? "Files open from your computer, and Save writes them back where they came from." : "Everything stays in this browser tab. Save downloads the file back to your computer."}</p>
              <p className="pg-kinds">
                {Object.values(EDITOR_LOADERS)
                  .map((entry) => `${entry.label}: ${entry.extensions.slice(0, 8).join(" ")}${entry.extensions.length > 8 ? " …" : ""}`)
                  .join("  ·  ")}
              </p>
            </div>
          ) : null}
          {tabs.map((tab) => {
            const Editor = editorComponent(tab.editor);
            return (
              <section key={tab.file.id} className="pg-editor" hidden={tab.file.id !== active}>
                {tab.shared && <SharedPresence file={tab.shared} dirty={tab.dirty} zh={zh}
                  copy={() => void downloadSharedCopy(tab)}
                  reload={() => {
                    if (!tab.dirty || window.confirm(zh ? "重新打开会放弃尚未保存的编辑。继续？" : "Reopening discards unsaved changes. Continue?")) {
                      void openShared(tab.shared!, tab.file.name, undefined, tab).catch((error) => setNotice(String(error)));
                    }
                  }} />}
                <Suspense fallback={<div className="pg-loading">Loading the {EDITOR_LOADERS[tab.editor].label} editor…</div>}>
                  {tab.shared ? <LiveSharedEditor Editor={Editor} file={tab.file} shared={tab.shared} zh={zh}
                    onSaveRequest={() => void save(tab.file.id)}
                    onDirty={(dirty) => setTabs((current) => current.map((entry) => entry.file.id === tab.file.id && entry.dirty !== dirty ? { ...entry, dirty } : entry))}
                    registerSave={(saver) => {
                      savers.current.set(tab.file.id, saver);
                      return () => { if (savers.current.get(tab.file.id) === saver) savers.current.delete(tab.file.id); };
                    }}
                    registerSharedSave={(handler) => {
                      sharedSavers.current.set(tab.file.id, handler);
                      return () => { if (sharedSavers.current.get(tab.file.id) === handler) sharedSavers.current.delete(tab.file.id); };
                    }} /> : <Editor
                    file={tab.file}
                    registerSave={(saver) => {
                      savers.current.set(tab.file.id, saver);
                      return () => {
                        if (savers.current.get(tab.file.id) === saver) savers.current.delete(tab.file.id);
                      };
                    }}
                    onSaveRequest={() => void save(tab.file.id)}
                    onDirty={() => setTabs((current) => current.map((entry) => (entry.file.id !== tab.file.id ? entry
                      : entry.dirty ? entry : { ...entry, dirty: true })))}
                  />}
                </Suspense>
              </section>
            );
          })}
        </main>
        <footer className="pg-foot">
          <a href={WEB_APP_URL}>MR Office</a> open-source editors · <a href={DESKTOP_DOWNLOAD_URL}>Get the free desktop app</a> · AGPL-3.0 with the terms in NOTICE.md
        </footer>
      </div>
    </EditorHostProvider>
  );
}
