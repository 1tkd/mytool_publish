import { readFlowSheet } from "./flow.ts";
import type { Driver } from "./types.ts";

export const swimlane: Driver = {
  id: "swimlane", label: "スイムレーン", words: /^swimlane(?:-beta)?\b/,
  template: 'swimlane LR\n  subgraph request ["依頼者"]\n    A[申請する]\n  end\n  subgraph review ["担当者"]\n    B{確認する}\n  end\n  A --> B',
  read: (reading) => readFlowSheet(reading, "swimlane"),
};
