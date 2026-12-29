import path from "node:path";
import type * as vscode from "vscode";

import { PNG_SCALE } from "../diagrams/diagramImageService.js";
import type {
  DocumentState,
  DocumentStateService,
} from "../services/documentStateService.js";
import { createWebviewHtml, escapeHtml } from "../utils/webviewHtml.js";
import type {
  DiagramImageFormat,
  DiagramRendererMessage,
  DiagramRenderFailure,
  DiagramRenderRequest,
} from "./previewMessages.js";

export const PREVIEW_PANEL_VIEW_TYPE = "md-hinagata.preview";
export const PREVIEW_PANEL_TITLE = "md-hinagata Preview";

/** Webview options without scripts or local resources. */
export const PREVIEW_BASE_OPTIONS = {
  enableScripts: false,
  localResourceRoots: [],
} as const satisfies vscode.WebviewOptions;

/**
 * VS Code adds `img { max-width: 100% }` to webviews, which would distort wide
 * images that have a `height` attribute. Any theme rule overrides this one.
 */
const PREVIEW_IMAGE_STYLE = ":where(img) { height: auto; }";

/** Matches the `pattern` of the setting in `package.json`, without "empty". */
export const CSS_COLOR_PATTERN =
  /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+|[a-zA-Z-]+\([^(){};"'<>\\]*\))$/;

export interface PreviewWebview {
  asWebviewUri(uri: vscode.Uri): vscode.Uri;
  cspSource: string;
  html: string;
  onDidReceiveMessage(
    listener: (message: DiagramRendererMessage) => void,
  ): vscode.Disposable;
  options: vscode.WebviewOptions;
  postMessage(message: DiagramRenderRequest): Thenable<boolean>;
}

export interface PreviewWebviewPanel {
  webview: PreviewWebview;
  dispose(): void;
  onDidDispose(listener: () => void): vscode.Disposable;
  reveal(column?: vscode.ViewColumn): void;
}

/** Stores the images that the Preview renders. */
export interface PreviewDiagramHost {
  refresh(): void;
  reportRenderFailure(key: string, failure: DiagramRenderFailure): void;
  storeImage(
    documentUri: string,
    format: DiagramImageFormat,
    key: string,
    data: string,
  ): Promise<void>;
}

export interface PreviewPanelHost {
  createPanel(): PreviewWebviewPanel;
  diagrams: PreviewDiagramHost;
  fileUri(fsPath: string): vscode.Uri;
  /** Raw value of the setting. The Preview ignores anything but a CSS color. */
  getBackground(documentUri: string | undefined): string;
  /** Path of the bundled `diagram-renderer.js`. */
  rendererScriptPath: string;
  revealPanel(panel: PreviewWebviewPanel): void;
}

interface DiagramRendering {
  documentUri: string;
  request: DiagramRenderRequest;
  unfinishedKeys: Set<string>;
  writes: Promise<void>[];
}

export class PreviewPanel {
  #rendering: DiagramRendering | undefined;
  readonly #documentStateSubscription: vscode.Disposable;
  #nextRequestId = 1;
  #panel: PreviewWebviewPanel | undefined;
  #renderedContent: string | undefined;

  public constructor(
    private readonly documentStateService: DocumentStateService,
    private readonly host: PreviewPanelHost,
  ) {
    this.#documentStateSubscription = this.documentStateService.subscribe(
      () => {
        this.render();
      },
    );
  }

  public get isVisible(): boolean {
    return this.#panel !== undefined;
  }

  public show(): void {
    const panel = this.getOrCreatePanel();
    this.render();
    this.host.revealPanel(panel);
  }

  public dispose(): void {
    this.#documentStateSubscription.dispose();
    this.#panel?.dispose();
    this.#panel = undefined;
  }

  private getOrCreatePanel(): PreviewWebviewPanel {
    if (this.#panel !== undefined) {
      return this.#panel;
    }

    const panel = this.host.createPanel();
    const messageSubscription = panel.webview.onDidReceiveMessage((message) => {
      this.handleMessage(panel, message);
    });
    panel.onDidDispose(() => {
      messageSubscription.dispose();
      this.#panel = undefined;
      this.#rendering = undefined;
    });
    this.#panel = panel;
    this.#renderedContent = undefined;
    return panel;
  }

  /** Updates an open Preview from the document state and the settings. */
  public render(): void {
    const panel = this.#panel;
    if (panel === undefined) {
      return;
    }

    const state = this.documentStateService.getState();
    const isActiveDocument = state.status === "active";
    const bodyHtml = isActiveDocument
      ? state.generatedHtml
      : `<main class="mh-preview-placeholder"><p>${escapeHtml("Preview will render here.")}</p></main>`;
    const imageDirectory = state.diagramImages?.directory;
    const pending = state.diagramImages?.pending ?? [];
    const backgroundStyles = createBackgroundStyles(
      this.host.getBackground(state.uri),
    );

    // Setting `html` reloads the webview. Skipping unchanged content keeps the
    // scroll position and a running diagram rendering while the author types.
    const content = JSON.stringify([
      isActiveDocument,
      bodyHtml,
      imageDirectory,
      state.uri,
      backgroundStyles,
      pending.map(({ key }) => key),
    ]);
    if (content === this.#renderedContent) {
      return;
    }
    this.#renderedContent = content;
    this.#rendering = this.createRendering(state);

    const { webview } = panel;
    const { rendererScriptPath } = this.host;
    const needsRenderer = this.#rendering !== undefined;
    webview.options = {
      ...PREVIEW_BASE_OPTIONS,
      enableScripts: needsRenderer,
      localResourceRoots: [
        ...(imageDirectory === undefined ? [] : [imageDirectory]),
        ...(needsRenderer ? [path.dirname(rendererScriptPath)] : []),
      ].map((directory) => this.host.fileUri(directory)),
    };
    webview.html = createWebviewHtml({
      allowGeneratedInlineStyles: isActiveDocument,
      baseHref:
        imageDirectory === undefined
          ? undefined
          : `${this.toWebviewUri(webview, path.dirname(imageDirectory))}/`,
      bodyHtml,
      cspSource: webview.cspSource,
      inlineStyles: [PREVIEW_IMAGE_STYLE, ...backgroundStyles],
      script: needsRenderer
        ? {
            // PNG conversion draws each SVG through a `data:` URL.
            allowDataImages: true,
            src: this.toWebviewUri(webview, rendererScriptPath),
          }
        : undefined,
      title: PREVIEW_PANEL_TITLE,
    });
  }

  private toWebviewUri(webview: PreviewWebview, fsPath: string): string {
    return webview.asWebviewUri(this.host.fileUri(fsPath)).toString();
  }

  private createRendering(state: DocumentState): DiagramRendering | undefined {
    const pending = state.diagramImages?.pending ?? [];
    if (state.uri === undefined || pending.length === 0) {
      return undefined;
    }

    const requestId = this.#nextRequestId;
    this.#nextRequestId += 1;
    return {
      documentUri: state.uri,
      request: {
        diagrams: pending,
        format: state.diagramImages?.format ?? "png",
        requestId,
        scale: PNG_SCALE,
        type: "render",
      },
      unfinishedKeys: new Set(pending.map(({ key }) => key)),
      writes: [],
    };
  }

  private handleMessage(
    panel: PreviewWebviewPanel,
    message: DiagramRendererMessage,
  ): void {
    const rendering = this.#rendering;
    if (rendering === undefined) {
      return;
    }

    if (message.type === "ready") {
      void panel.webview.postMessage(rendering.request);
      return;
    }

    // Results of a page that has been replaced are ignored.
    if (message.requestId !== rendering.request.requestId) {
      return;
    }

    if (message.type === "done") {
      void this.finishRendering(rendering);
      return;
    }

    if (!rendering.unfinishedKeys.delete(message.key)) {
      return;
    }

    const { diagrams } = this.host;
    if (message.type === "failed") {
      diagrams.reportRenderFailure(message.key, message.failure);
      return;
    }

    rendering.writes.push(
      diagrams.storeImage(
        rendering.documentUri,
        rendering.request.format,
        message.key,
        message.data,
      ),
    );
  }

  private async finishRendering(rendering: DiagramRendering): Promise<void> {
    await Promise.allSettled(rendering.writes);
    this.host.diagrams.refresh();
  }
}

/**
 * The layer comes after the one of the VS Code default styles and before the
 * theme CSS, so any `body` background of the theme overrides the setting, even
 * in a layer or with `:where()`.
 */
function createBackgroundStyles(background: string): string[] {
  const color = background.trim();
  return CSS_COLOR_PATTERN.test(color)
    ? [`@layer md-hinagata-preview { body { background-color: ${color}; } }`]
    : [];
}
