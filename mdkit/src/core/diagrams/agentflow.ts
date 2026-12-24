import { readFlowSheet } from "./flow.ts";
import type { Driver } from "./types.ts";

export const agentflow: Driver = {
  id: "agentflow", label: "エージェントフロー", words: /^agentflow(?:-beta)?\b/,
  template: 'agentflow TB\n  flow worker["作業担当"]\n    A["依頼"]@{ shape: input }\n    B["調べる"]@{ shape: task }\n    C["確かか"]@{ shape: decision }\n    A --> B --> C\n  end',
  read: (reading) => readFlowSheet(reading, "agentflow"),
};
