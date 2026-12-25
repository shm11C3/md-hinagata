/** Messages between the Preview panel and `media/preview/diagramRenderer.ts`. */

export type DiagramImageFormat = "png" | "svg";

export interface DiagramRenderFailure {
  line?: number;
  reason: "conversion" | "limit" | "syntax" | "unknown" | "unsupported-diagram";
}

export interface DiagramRenderRequest {
  diagrams: readonly { key: string; source: string }[];
  format: DiagramImageFormat;
  requestId: number;
  /** Pixels per CSS pixel in PNG images. */
  scale: number;
  type: "render";
}

export type DiagramRendererMessage =
  | { type: "ready" }
  /** `data` is SVG text, or a base64 PNG. */
  | { data: string; key: string; requestId: number; type: "rendered" }
  | {
      failure: DiagramRenderFailure;
      key: string;
      requestId: number;
      type: "failed";
    }
  | { requestId: number; type: "done" };
