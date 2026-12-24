import { useEffect, useMemo, useState, type Ref, type RefObject } from "react";
import type { MdHost } from "../host.ts";
import { convert } from "../core/formats/index.ts";
import { validName } from "../core/names.ts";
import { MdWorkspace, type MdWorkspaceHandle } from "./MdWorkspace.tsx";

export function TextileView({ id, name, text, host, onHash, scrollerRef, articleRef, wheelTextSize, bar, ref }: {
  id: string; name: string; text: string; host: MdHost; onHash(hash: string): boolean;
  scrollerRef?: RefObject<HTMLDivElement | null>; articleRef?: RefObject<HTMLElement | null>; wheelTextSize?: boolean;
  bar?: HTMLElement | null; ref?: Ref<MdWorkspaceHandle>;
}) {
  const result = useMemo(() => {
    try { return convert(text, "textile", "markdown"); }
    catch { return { text, warnings: ["変換できなかったため、元の本文を表示しています"] }; }
  }, [text]);
  const [saving, setSaving] = useState(false);
  const [showName, setShowName] = useState(false);
  const [candidate, setCandidate] = useState(name.replace(/\.textile$/i, ".md"));
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    const initial = name.replace(/\.textile$/i, ".md");
    setCandidate(initial); setShowName(false); setMessage("");
    void host.suggestName?.(initial).then((value) => { if (active) setCandidate(value); }, () => {});
    return () => { active = false; };
  }, [name, host]);
  return <div className="mdk-workspace">
    <div className="mdk-message"><span>Textile を Markdown に変換して表示しています</span>
      <details><summary>警告 {result.warnings.length} 件</summary><ul>{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></details>
      {host.saveAs && <button type="button" onClick={() => setShowName(true)}>md として別名で保存</button>}
    </div>
    {showName && <form className="mdk-insert-form" onSubmit={async (e) => {
      e.preventDefault();
      if (saving || !host.saveAs) return;
      if (!validName(candidate) || !/\.md$/i.test(candidate)) { setMessage("使えるファイル名を .md 付きで入力してください"); return; }
      setSaving(true);
      try {
        const saved = await host.saveAs(candidate, result.text);
        if (saved.ok) { setMessage("保存しました"); setShowName(false); if (saved.target) host.open(saved.target, null); }
        else setMessage(saved.message);
      } catch { setMessage("保存できませんでした"); }
      finally { setSaving(false); }
    }}><label>名前 <input autoFocus value={candidate} onChange={(e) => setCandidate(e.target.value)} /></label>
      <button type="submit" disabled={saving}>新しいファイルに保存</button><button type="button" onClick={() => setShowName(false)}>戻る</button>
    </form>}
    {message && <div className="mdk-message" role="status">{message}</div>}
    <MdWorkspace ref={ref} bar={bar} id={id} text={result.text} base={null} host={host} mode="view" onModeChange={() => {}}
      onHash={onHash} scrollerRef={scrollerRef} articleRef={articleRef} wheelTextSize={wheelTextSize} />
  </div>;
}
