import type { ComponentType, SVGProps } from "react";
import type { LinkLook, ShapeKind } from "../core/flowchart.ts";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;
const icon = (body: React.JSX.Element): Icon => (props) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" {...props}>{body}</svg>;

const shapes: Record<Exclude<ShapeKind, "other">, Icon> = {
  "rect": icon(<rect x="2" y="6" width="20" height="12" />),
  "diamond": icon(<path d="m12 3 10 9-10 9L2 12z" />),
  "stadium": icon(<rect x="2" y="6" width="20" height="12" rx="6" />),
  "lean-right": icon(<path d="M7 6h15l-5 12H2z" />),
  "cylinder": icon(<path d="M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0" />),
  "circle": icon(<circle cx="12" cy="12" r="9" />),
  "round": icon(<rect x="2" y="6" width="20" height="12" rx="3" />),
  "subroutine": icon(<path d="M2 6h20v12H2zM6 6v12M18 6v12" />),
  "hexagon": icon(<path d="M7 6h10l5 6-5 6H7l-5-6z" />),
  "doublecircle": icon(<><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="7" /></>),
  "ellipse": icon(<ellipse cx="12" cy="12" rx="10" ry="6.5" />),
  "trapezoid": icon(<path d="M7 6h10l5 12H2z" />),
  "trapezoid-alt": icon(<path d="M2 6h20l-5 12H7z" />),
  "lean-left": icon(<path d="M2 6h15l5 12H7z" />),
  "flag": icon(<path d="M2 6h20v12H2l5-6z" />),
};

const HEADS = { arrow: "m17 7 5 5-5 5", circle: "M22 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0", cross: "m16 8 6 8m0-8-6 8", none: "" };
const line = ({ stroke, head, both }: LinkLook): Icon => icon(<>
  <path d={`M${both ? 3 : 2} 12h${head === "circle" ? 14 : 19}`} strokeWidth={stroke === "thick" ? 3.5 : 1.75} strokeDasharray={stroke === "dotted" ? "2 3.5" : undefined} />
  <path d={HEADS[head]} />{both && <path d={HEADS[head]} transform="matrix(-1 0 0 1 24 0)" />}
</>);
const lines = new Map<string, Icon>();

/** 部品が付けた名前の絵。`shape:<形>` と `link:<線> <先> [both]`。 */
export function iconOf(name: string | undefined): Icon | undefined {
  if (name?.startsWith("shape:")) return shapes[name.slice(6) as keyof typeof shapes];
  if (!name?.startsWith("link:")) return undefined;
  const [stroke, head, both] = name.slice(5).split(" ");
  // 毎回作り直すと、描くたびに別の部品とみなされて付け直しになる。
  if (!lines.has(name)) lines.set(name, line({ stroke, head, both: !!both } as LinkLook));
  return lines.get(name);
}
