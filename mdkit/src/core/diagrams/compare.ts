import type { Item, Sheet } from "./types.ts";

export type Mark = "add" | "change";
export interface SheetChanges { items: Map<string, Mark>; removed: Item[]; /** 題や向きなど、図全体の設定が変わった */ whole: boolean }
const signature = (item: Item) => JSON.stringify([item.kind, item.from, item.to, item.parent, ...item.fields.map((field) => [field.id, field.value])]);

/** 項目の `id`（利用者が付けた名前から作られる）で組にして比べる。並びや書き方だけの違いは数えない。 */
export function compareSheets(before: Sheet, now: Sheet): SheetChanges {
  const old = new Map(before.items.map((item) => [item.id, item]));
  const items = new Map<string, Mark>();
  const added: Item[] = [];
  for (const item of now.items) {
    const was = old.get(item.id);
    old.delete(item.id);
    if (!was) added.push(item);
    else if (signature(was) !== signature(item)) items.set(item.id, "change");
  }
  // 名前を替えると `id` も変わる。同じ種類で、名前のほかが同じ物が 1 つだけ消えていれば、替えた物とみなす。
  const rest = (item: Item) => JSON.stringify([item.kind, item.parent, ...item.fields.filter((field) => field.id !== item.main && field.id !== "name").map((field) => [field.id, field.value])]);
  for (const item of added) {
    const twins = [...old.values()].filter((other) => rest(other) === rest(item));
    const single = item.shape === "box" && twins.length === 1 && added.filter((other) => rest(other) === rest(item)).length === 1;
    if (single) old.delete(twins[0].id);
    items.set(item.id, single ? "change" : "add");
  }
  const whole = JSON.stringify(before.fields.map((field) => [field.id, field.value])) !== JSON.stringify(now.fields.map((field) => [field.id, field.value]));
  return { items, removed: [...old.values()], whole };
}
