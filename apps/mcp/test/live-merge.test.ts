import assert from "node:assert/strict";
import test from "node:test";

import { LiveConflict, mergeLiveContent } from "../src/live-merge.ts";

test("merges separated and simultaneous insertion edits without losing either user's text", () => {
  assert.equal(mergeLiveContent("Notes.txt", "abc def", "ABC def", "abc DEF"), "ABC DEF");
  assert.equal(mergeLiveContent("Notes.txt", "Hello", "Hello B", "Hello A"), "Hello A B");
  assert.throws(() => mergeLiveContent("Notes.txt", "abc", "xyc", "azc"), LiveConflict);
});

test("merges independent workbook cell edits and rich text changes", () => {
  const base = { sheets: [{ id: "sheet-1", cells: { "0:0": "one", "1:0": "two" } }] };
  const left = structuredClone(base);
  const right = structuredClone(base);
  left.sheets[0]!.cells["0:0"] = "first";
  right.sheets[0]!.cells["1:0"] = "second";
  const merged = mergeLiveContent("Workbook.mrsheet", JSON.stringify(base), JSON.stringify(left), JSON.stringify(right));
  assert.deepEqual(JSON.parse(merged).sheets[0].cells, { "0:0": "first", "1:0": "second" });
  const doc = (text: string) => JSON.stringify({ content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  assert.deepEqual(JSON.parse(mergeLiveContent("Notes.mrdoc", doc("abc def"), doc("ABC def"), doc("abc DEF"))), JSON.parse(doc("ABC DEF")));
});
