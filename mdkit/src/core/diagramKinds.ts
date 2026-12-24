import { agentflow } from "./diagrams/agentflow.ts";
import { classDiagram } from "./diagrams/classDiagram.ts";
import { er } from "./diagrams/er.ts";
import { flow } from "./diagrams/flow.ts";
import { gantt } from "./diagrams/gantt.ts";
import { ishikawa } from "./diagrams/ishikawa.ts";
import { journey } from "./diagrams/journey.ts";
import { json } from "./diagrams/json.ts";
import { kanban } from "./diagrams/kanban.ts";
import { mindmap } from "./diagrams/mindmap.ts";
import { pie } from "./diagrams/pie.ts";
import { sequence } from "./diagrams/sequence.ts";
import { state } from "./diagrams/state.ts";
import { swimlane } from "./diagrams/swimlane.ts";
import { timeline } from "./diagrams/timeline.ts";
import { treemap } from "./diagrams/treemap.ts";
import { treeView } from "./diagrams/treeView.ts";
import { zenuml } from "./diagrams/zenuml.ts";
import { requirement } from "./diagrams/requirement.ts";
import { usecase } from "./diagrams/usecase.ts";
import { block } from "./diagrams/block.ts";
import { architecture } from "./diagrams/architecture.ts";
import { c4 } from "./diagrams/c4.ts";
import { eventmodeling } from "./diagrams/eventmodeling.ts";
import { quadrant } from "./diagrams/quadrant.ts";
import { radar } from "./diagrams/radar.ts";
import { xychart } from "./diagrams/xychart.ts";
import { sankey } from "./diagrams/sankey.ts";
import { packet } from "./diagrams/packet.ts";
import { venn } from "./diagrams/venn.ts";
import { gitgraph } from "./diagrams/gitgraph.ts";
import { cynefin } from "./diagrams/cynefin.ts";
import { wardley } from "./diagrams/wardley.ts";
import { railroad } from "./diagrams/railroad.ts";
import type { Driver } from "./diagrams/types.ts";

/** 直接編集できる図の種類。よく使う物から並べ、`MAIN` 個より後ろは「そのほか」にまとめる。 */
export const diagramKinds: Driver[] = [flow, sequence, classDiagram, state, er, gantt, pie, mindmap, timeline, kanban,
  gitgraph, quadrant, xychart, requirement, usecase, architecture, c4, block, sankey, radar, journey, swimlane,
  treeView, treemap, ishikawa, venn, packet, json, eventmodeling, cynefin, wardley, railroad, zenuml, agentflow];
export const MAIN = 10;

export function kindOf(code: string): Driver | null {
  const body = code.replace(/^\s*---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, "").replace(/^(\s*%%(\{[\s\S]*?\}%%|[^\n]*))*\s*/, "");
  return diagramKinds.find((kind) => kind.words.test(body)) ?? null;
}
export const isTemplate = (code: string) => !code.trim() || diagramKinds.some((kind) => kind.template === code.trim());
