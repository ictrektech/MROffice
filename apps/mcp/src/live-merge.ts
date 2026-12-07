/** Merge edits relative to the snapshot both editors saw. Ambiguous overlapping
 * changes fail explicitly, so neither editor's working copy is discarded. */
export class LiveConflict extends Error {}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Value = Json | undefined;
const equal = (a: Value, b: Value) => a === b || JSON.stringify(a) === JSON.stringify(b);

function conflict(): never {
  throw new LiveConflict("Both editors changed the same part. Keep your copy and reopen the public file.");
}

function splice<T>(base: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean) {
  let first = 0;
  while (first < base.length && first < next.length && same(base[first]!, next[first]!)) first++;
  let last = 0;
  while (last < base.length - first && last < next.length - first &&
    same(base[base.length - last - 1]!, next[next.length - last - 1]!)) last++;
  return { start: first, end: base.length - last, value: next.slice(first, next.length - last) };
}

function combine<T>(base: readonly T[], mine: readonly T[], theirs: readonly T[], same: (a: T, b: T) => boolean) {
  const a = splice(base, mine, same);
  const b = splice(base, theirs, same);
  if (a.start === b.start && a.end === b.end && a.start === a.end) {
    // A shared insertion point has a stable order: the earlier accepted edit first.
    return [...base.slice(0, a.start), ...b.value, ...a.value, ...base.slice(a.end)];
  }
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  if (first.end > second.start || first.start === second.start) return conflict();
  return [...base.slice(0, first.start), ...first.value, ...base.slice(first.end, second.start),
    ...second.value, ...base.slice(second.end)];
}

function record(value: Value): value is Record<string, Json> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function identity(value: Value): Value {
  return record(value) ? value.id ?? value.type : undefined;
}

function merge(base: Value, mine: Value, theirs: Value, depth = 0): Value {
  if (equal(mine, base)) return theirs;
  if (equal(theirs, base) || equal(mine, theirs)) return mine;
  if (depth > 80) return conflict();
  if (typeof base === "string" && typeof mine === "string" && typeof theirs === "string") {
    return combine([...base], [...mine], [...theirs], Object.is).join("");
  }
  if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs)) {
    if (base.length === mine.length && base.length === theirs.length &&
      base.every((item, index) => identity(item) === identity(mine[index]) && identity(item) === identity(theirs[index]))) {
      return base.map((item, index) => merge(item, mine[index], theirs[index], depth + 1) ?? null);
    }
    return combine(base, mine, theirs, equal);
  }
  if (record(base) && record(mine) && record(theirs)) {
    if (!equal(identity(base), identity(mine)) || !equal(identity(base), identity(theirs))) return conflict();
    const keys = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]);
    const get = (item: Record<string, Json>, key: string) => Object.hasOwn(item, key) ? item[key] : undefined;
    return Object.fromEntries([...keys].flatMap((key) => {
      const value = merge(get(base, key), get(mine, key), get(theirs, key), depth + 1);
      return value === undefined ? [] : [[key, value]];
    }));
  }
  return conflict();
}

export function mergeLiveContent(path: string, base: string, mine: string, theirs: string): string {
  if (mine === base) return theirs;
  if (theirs === base || mine === theirs) return mine;
  if (!/\.(?:mrdoc|mrsheet|mrslides)(?:\.json)?$/i.test(path)) {
    return merge(base, mine, theirs) as string;
  }
  let snapshots: Json[];
  try {
    snapshots = [base, mine, theirs].map((value) => JSON.parse(value));
  } catch {
    return conflict();
  }
  return `${JSON.stringify(merge(snapshots[0], snapshots[1], snapshots[2]))}\n`;
}
