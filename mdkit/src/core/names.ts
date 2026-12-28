/** 一覧の名前だけから空いている候補を作る。実際の作成時にも必ず重複を断る。 */
export function availableName(name: string, existing: Iterable<string>): string {
  const names = new Set(Array.from(existing, (item) => item.toLowerCase()));
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let candidate = name;
  for (let i = 2; names.has(candidate.toLowerCase()); i++) candidate = `${stem} (${i})${ext}`;
  return candidate;
}

export function documentFileName(name: string): string {
  return !validName(name) || name.includes(".") ? name : name + ".md";
}

export function validName(name: string): boolean {
  return !!name && name !== "." && name !== ".." && !/[<>:"/\\|?*\u0000-\u001f]/.test(name)
    && !/[. ]$/.test(name) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
