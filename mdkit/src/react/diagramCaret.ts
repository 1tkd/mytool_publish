import type { Node } from "@milkdown/kit/prose/model";
import { NodeSelection, Plugin, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

export const isDiagram = (node: Node | null | undefined): boolean => node?.type.name === "code_block" && node.attrs.language === "mermaid";
export const SOURCE_OPEN = "mdkSourceOpen";
const hidden = (view: EditorView, pos: number) => { const dom = view.nodeDOM(pos); return dom instanceof HTMLElement && !(SOURCE_OPEN in dom.dataset); };

/**
 * 隠したソースの中に文字のカーソルを置かない。見えない所に文字が入ると、気づかないまま図が壊れる。
 * 図を 1 つの物として選び、文字を打ったら図の下に新しい行を作る。
 */
export function diagramCaret(): Plugin {
  return new Plugin({
    view: () => ({
      update(view) {
        const { selection, doc, tr } = view.state;
        if (!(selection instanceof TextSelection)) return;
        const { $from, $to } = selection;
        if (!isDiagram($from.parent) || !$from.sameParent($to) || !hidden(view, $from.before())) return;
        view.dispatch(tr.setSelection(NodeSelection.create(doc, $from.before())).setMeta("addToHistory", false));
      },
    }),
    props: {
      handleKeyDown(view, event) {
        const { selection, tr, doc, schema } = view.state;
        if (!view.editable || event.ctrlKey || event.metaKey || event.altKey) return false;
        if (selection instanceof NodeSelection && isDiagram(selection.node)) {
          if (event.key !== "Enter" && event.key.length !== 1 && event.keyCode !== 229) return false;
          // 選んだまま打つと、既定では図が文字に置き換わる。
          tr.insert(selection.to, schema.nodes.paragraph.create());
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.to + 1)).scrollIntoView());
          if (event.key !== "Enter") return false;
          event.preventDefault();
          return true;
        }
        if (!selection.empty || !(selection instanceof TextSelection) || (event.key !== "Backspace" && event.key !== "Delete")) return false;
        const back = event.key === "Backspace";
        const { $from } = selection;
        if (!$from.depth || isDiagram($from.parent) || $from.parentOffset !== (back ? 0 : $from.parent.content.size)) return false;
        const edge = doc.resolve(back ? $from.before() : $from.after());
        const next = back ? edge.nodeBefore : edge.nodeAfter;
        if (!isDiagram(next)) return false;
        const pos = back ? edge.pos - next!.nodeSize : edge.pos;
        // 既定では、隣の段落の文字が図のソースにつながってしまう。
        if (!hidden(view, pos)) return false;
        view.dispatch(tr.setSelection(NodeSelection.create(doc, pos)));
        event.preventDefault();
        return true;
      },
    },
  });
}
