import type { SVGProps } from "react";
import type { TableEdit } from "./tableCommands.ts";

type IconProps = SVGProps<SVGSVGElement>;
const Base = ({ children, ...props }: IconProps) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" {...props}>{children}</svg>;

// 追加は、増える側に「＋」。削除は、消える行・列を塗りつぶして右下に「−」。
const col = <><rect x="2" y="3" width="11" height="18" rx="1" /><path d="M7.5 3v18M2 9h11M2 15h11M19 8.5v7M15.5 12h7" /></>;
const row = <><rect x="3" y="2" width="18" height="11" rx="1" /><path d="M3 7.5h18M9 2v11M15 2v11M12 15.5v7M8.5 19h7" /></>;
const minus = <path d="M15 21.7h7" strokeWidth={2.5} />;
const frame = <rect x="2" y="1" width="20" height="16" rx="1" />;

/** 引用。字下げした文の左に縦長の帯があり、画面での引用と同じ形。 */
export const QuoteIcon = (props: IconProps) => <Base {...props}><rect x="2" y="3" width="3.5" height="18" rx=".5" fill="currentColor" stroke="none" /><path d="M10 6h12M10 12h12M10 18h8" /></Base>;

export const tableIcons: Record<TableEdit, (props: IconProps) => React.JSX.Element> = {
  "row-above": (props) => <Base {...props}><g transform="matrix(1 0 0 -1 0 24)">{row}</g></Base>,
  "row-below": (props) => <Base {...props}>{row}</Base>,
  "col-left": (props) => <Base {...props}><g transform="matrix(-1 0 0 1 24 0)">{col}</g></Base>,
  "col-right": (props) => <Base {...props}>{col}</Base>,
  "delete-row": (props) => <Base {...props}>{frame}<path d="M2 6.3h20v5.4H2z" fill="currentColor" /><path d="M12 1v5M12 12v5" />{minus}</Base>,
  "delete-col": (props) => <Base {...props}>{frame}<path d="M8.6 1h6.8v16H8.6z" fill="currentColor" /><path d="M2 9h6M16 9h6" />{minus}</Base>,
  "delete-table": (props) => <Base {...props}><rect x="2" y="1" width="20" height="16" rx="1" fill="currentColor" /><path d="M2.9 6.3h18.2M2.9 11.7h18.2M8.6 1.9v14.2M15.4 1.9v14.2" stroke="var(--background, #fff)" strokeWidth={1.25} />{minus}</Base>,
};
