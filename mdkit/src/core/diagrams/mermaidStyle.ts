export const labelStyles = {
  band: "線が広がる帯",
  beside: "線のそばに配置",
  box: "実線の枠",
  dashed: "破線の枠",
};
export type LabelStyle = keyof typeof labelStyles;
export interface MermaidStyle {
  font: number;
  stroke: number;
  margin: number;
  labels: LabelStyle;
  crowdedOnly: boolean;
}
export const standardStyle: MermaidStyle = { font: 14, stroke: 2, margin: 100, labels: "band", crowdedOnly: true };

/** 文字と余白は配置を決める前に渡す。SVG の文字だけを変えると箱からはみ出す。 */
export function mermaidConfig(dark: boolean, style: MermaidStyle) {
  const ratio = style.margin / 100;
  const spacing = { nodeSpacing: 50 * ratio, rankSpacing: 50 * ratio, diagramPadding: 8 * ratio, padding: 15 * ratio };
  return {
    theme: dark ? "dark" as const : "default" as const,
    ...(style.font !== standardStyle.font && { fontSize: style.font, themeVariables: { fontSize: `${style.font}px` } }),
    ...(ratio !== 1 && {
      flowchart: spacing,
      sequence: { actorMargin: 50 * ratio, messageMargin: 35 * ratio, diagramMarginX: 50 * ratio, diagramMarginY: 10 * ratio },
    }),
  };
}
