/**
 * The only script that the Preview runs. It renders the diagram sources that
 * the extension sends, and never reads the displayed HTML.
 */
import type {
  DiagramRendererMessage,
  DiagramRenderRequest,
} from "../../src/panels/previewMessages.js";
import {
  createMermaidFailure,
  type MermaidDiagram,
  renderMermaidDiagram,
} from "./mermaidDiagram.js";

declare function acquireVsCodeApi(): {
  postMessage(message: DiagramRendererMessage): void;
};

const PNG_DATA_URL_PREFIX = "data:image/png;base64,";

const vscode = acquireVsCodeApi();

window.addEventListener(
  "message",
  (event: MessageEvent<DiagramRenderRequest>) => {
    if (event.data?.type === "render") {
      void renderAll(event.data);
    }
  },
);
vscode.postMessage({ type: "ready" });

async function renderAll(request: DiagramRenderRequest): Promise<void> {
  const { requestId } = request;
  for (const { key, source } of request.diagrams) {
    vscode.postMessage(await renderDiagram(request, key, source));
  }
  vscode.postMessage({ requestId, type: "done" });
}

async function renderDiagram(
  { format, requestId, scale }: DiagramRenderRequest,
  key: string,
  source: string,
): Promise<DiagramRendererMessage> {
  let diagram: MermaidDiagram;
  try {
    diagram = await renderMermaidDiagram(`mermaid-${key}`, source);
  } catch (error) {
    return {
      failure: createMermaidFailure(error),
      key,
      requestId,
      type: "failed",
    };
  }

  const data =
    format === "svg"
      ? diagram.svg
      : await convertToPng(diagram, scale).catch(() => undefined);
  return data === undefined
    ? { failure: { reason: "conversion" }, key, requestId, type: "failed" }
    : { data, key, requestId, type: "rendered" };
}

async function convertToPng(
  { height, svg, width }: MermaidDiagram,
  scale: number,
): Promise<string | undefined> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d");
  if (context === null) {
    return undefined;
  }

  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  // An empty data URL means that the canvas exceeds the browser's size limit.
  const dataUrl = canvas.toDataURL("image/png");
  return dataUrl.startsWith(PNG_DATA_URL_PREFIX)
    ? dataUrl.slice(PNG_DATA_URL_PREFIX.length)
    : undefined;
}
