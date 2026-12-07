import { convertToHtml } from "mammoth";
import { MAX_WORD_HTML_CHARS, MAX_WORD_INPUT_BYTES } from "./wordImportLimits";

self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    if (data.byteLength > MAX_WORD_INPUT_BYTES) throw new Error("size");
    const result = await convertToHtml({ arrayBuffer: data }, {
      externalFileAccess: false,
      includeEmbeddedStyleMap: false,
      ignoreEmptyParagraphs: false,
      styleMap: ["u => u", "highlight => mark"],
    });
    if (result.value.length > MAX_WORD_HTML_CHARS) throw new Error("size");
    self.postMessage({ html: result.value });
  } catch (error) {
    self.postMessage({ error: error instanceof Error && error.message === "size" ? "size" : "invalid" });
  }
};
