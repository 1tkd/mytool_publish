import type { Item } from "../core/diagrams/types.ts";
import type { Figure, Place } from "./diagramFigure.ts";

export interface Connection {
  id: string;
  place: Place;
  ends?: [string, string];
  shape?: string;
}

/** 表示上の近さではなく、図のソースで直接結ばれた項目だけを拾う。 */
export function connectionsOf(items: Pick<Item, "id" | "from" | "to" | "marks" | "fields">[], figure: Figure): Connection[] {
  const nodes = new Set<string>();
  const lines: Connection[] = [];
  const placeOf = (item: typeof items[number]) => figure.places.get((item.marks ?? [item.id])[0]);
  for (const item of items) {
    if (!item.from || !item.to) continue;
    const place = placeOf(item);
    if (!place?.line) continue;
    lines.push({ id: item.id, place, ends: [item.from, item.to] });
    nodes.add(item.from); nodes.add(item.to);
  }
  for (const item of items) if (nodes.has(item.id)) {
    const place = placeOf(item);
    if (place) lines.push({ id: item.id, place, shape: item.fields.find((field) => field.id === "shape")?.value });
  }
  return lines;
}

export function connected(connections: Connection[], hover: string | null): Set<string> {
  const active = new Set<string>();
  if (hover) for (const { id, ends } of connections) {
    if (!ends || id !== hover && !ends.includes(hover)) continue;
    active.add(id); active.add(ends[0]); active.add(ends[1]);
  }
  return active;
}

/** 枠に入る軸は中央、はみ出す軸はマウスの位置と同じ割合で動かす。 */
export function panOffset(content: number, viewport: number, fraction: number): number {
  return Math.max(0, content - viewport) * Math.min(1, Math.max(0, fraction));
}

export function zoomScale(width: number, viewport: number): number {
  return Math.min(3, Math.max(1, 2 * viewport / width));
}
