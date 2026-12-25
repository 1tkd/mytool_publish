import { useMemo } from "react";
import { labelStyles, standardStyle, type LabelStyle, type MermaidStyle } from "../core/diagrams/mermaidStyle.ts";
import { prefOf, readPref, usePref, useTextPref } from "./prefs.ts";

export function labelStyle(raw: string | null): LabelStyle {
  return raw && Object.hasOwn(labelStyles, raw) ? raw as LabelStyle : standardStyle.labels;
}
export function readDiagramPrefs(): MermaidStyle {
  return { font: prefOf("mermaidFont", readPref("mermaidFont")), stroke: prefOf("mermaidStroke", readPref("mermaidStroke")),
    margin: prefOf("mermaidMargin", readPref("mermaidMargin")), labels: labelStyle(readPref("mermaidLabels")),
    crowdedOnly: readPref("mermaidPointer") !== "always" };
}
export function useDiagramPrefs(): MermaidStyle {
  const [font] = usePref("mermaidFont"), [stroke] = usePref("mermaidStroke"), [margin] = usePref("mermaidMargin");
  const labels = labelStyle(useTextPref("mermaidLabels")), crowdedOnly = useTextPref("mermaidPointer") !== "always";
  return useMemo(() => ({ font, stroke, margin, labels, crowdedOnly }), [font, stroke, margin, labels, crowdedOnly]);
}
