import mermaid, { MermaidError } from "mermaid";

import type { DiagramRenderFailure } from "../../src/panels/previewMessages.js";

export interface MermaidDiagram {
  height: number;
  svg: string;
  width: number;
}

// `initialize` freezes these values. mermaid ignores `securityLevel` and
// `output` in diagram text, so a document cannot override them.
mermaid.initialize({
  output: { cssVariables: false },
  securityLevel: "strict",
  startOnLoad: false,
  theme: "default",
});

export async function renderMermaidDiagram(
  id: string,
  source: string,
): Promise<MermaidDiagram> {
  const { height, svg, width } = await mermaid.render(id, source);
  return createStandaloneDiagram(svg, width, height);
}

/** Gives the SVG a fixed size and a background, so it also works as a file. */
function createStandaloneDiagram(
  svg: string,
  naturalWidth: number,
  naturalHeight: number,
): MermaidDiagram {
  const width = Math.max(1, Math.ceil(naturalWidth));
  const height = Math.max(1, Math.ceil(naturalHeight));
  const rootEnd = svg.indexOf(">");
  const root = svg
    .slice(0, rootEnd)
    .replace(/ (?:width|height|style)="[^"]*"/g, "");
  return {
    height,
    svg: `${root} width="${width}" height="${height}" style="background-color:white"${svg.slice(rootEnd)}`,
    width,
  };
}

/** Keeps only the kind and line: mermaid messages can quote diagram source. */
export function createMermaidFailure(error: unknown): DiagramRenderFailure {
  if (!(error instanceof MermaidError)) {
    return { reason: "unknown" };
  }

  switch (error.code) {
    case "SYNTAX":
      return { line: error.line, reason: "syntax" };
    case "UNSUPPORTED_DIAGRAM":
      return { reason: "unsupported-diagram" };
    case "LIMIT":
      return { reason: "limit" };
    default:
      return { reason: "unknown" };
  }
}
