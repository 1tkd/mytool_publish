import { useId } from "react";
import type { Box } from "./diagramFigure.ts";
import { connected, type Connection } from "./diagramInteraction.ts";

/** 画像はそのままにして、図形と線の座標だけを重ねる。編集用のレイヤーがあればそちらが操作を受ける。 */
export function Connections({ view, connections, hover }: { view: Box; connections: Connection[]; hover: string | null }) {
  const active = connected(connections, hover), prefix = useId();
  return <svg className="mdk-connections" aria-hidden="true" viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}>
    {connections.map(({ id, place, ends, shape }, index) => {
      const { line, label, boxes } = place;
      const on = active.has(id) || undefined;
      if (ends && line) {
        const clip = prefix + index;
        const path = line.exact ?? { d: line.d };
        return <g key={id} data-item={id} data-lit={on}>
          <path {...path} className="mdk-connection-hit" />
          {label && <rect {...label} className="mdk-connection-label" />}
          {on && <>
            {label && <clipPath id={clip}><path clipRule="evenodd"
              d={`M${view.x},${view.y}h${view.width}v${view.height}h${-view.width}Z M${label.x},${label.y}h${label.width}v${label.height}h${-label.width}Z`} /></clipPath>}
            <g clipPath={label ? `url(#${clip})` : undefined}><path {...path} className="mdk-connection-line" /></g>
          </>}
        </g>;
      }
      const outline = line?.exact && Math.hypot(line.start.x - line.end.x, line.start.y - line.end.y) < 1;
      return <g key={id} data-item={id} data-lit={on} className="mdk-connection-node">
        {outline ? <path {...line!.exact} /> : boxes.map((b, i) => /circle|ellipse/.test(shape ?? "")
          ? <ellipse key={i} cx={b.x + b.width / 2} cy={b.y + b.height / 2} rx={b.width / 2} ry={b.height / 2} />
          : <rect key={i} {...b} rx={4} />)}
      </g>;
    })}
  </svg>;
}
