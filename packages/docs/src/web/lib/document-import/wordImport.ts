import { importWordHtml } from "./htmlDocument";
import { MAX_WORD_INPUT_BYTES } from "./wordImportLimits";

export { MAX_WORD_INPUT_BYTES };

export async function importWordDocument(file: File): Promise<{ name: string; bytes: Uint8Array }> {
  if (file.size > MAX_WORD_INPUT_BYTES) throw new Error("size");
  const input = await file.arrayBuffer();
  const worker = new Worker(new URL("./wordImport.worker.ts", import.meta.url), { type: "module" });
  const html = await new Promise<string>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(() => reject(new Error("timeout"))), 30_000);
    function finish(done: () => void) {
      window.clearTimeout(timeout);
      worker.terminate();
      done();
    }
    worker.onmessage = ({ data }: MessageEvent<{ html?: string; error?: string }>) => {
      finish(() => typeof data.html === "string" ? resolve(data.html) : reject(new Error(data.error ?? "invalid")));
    };
    worker.onerror = () => finish(() => reject(new Error("invalid")));
    worker.postMessage(input, [input]);
  });
  const title = file.name.replace(/\.docx$/i, "") || "Untitled";
  const content = importWordHtml(html);
  const bytes = new TextEncoder().encode(JSON.stringify({ format: "mrnote.document", version: 1, title, content }));
  if (bytes.length > MAX_WORD_INPUT_BYTES) throw new Error("size");
  return { name: `${title}.mrdoc`, bytes };
}
