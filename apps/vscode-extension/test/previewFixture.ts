import type * as vscode from "vscode";

import type {
  DiagramRendererMessage,
  DiagramRenderRequest,
} from "../src/panels/previewMessages.js";
import type {
  PreviewPanelHost,
  PreviewWebviewPanel,
} from "../src/panels/previewPanel.js";

export interface PreviewPanelFixture extends PreviewWebviewPanel {
  postedMessages: DiagramRenderRequest[];
  receiveMessage(message: DiagramRendererMessage): void;
  revealCount: number;
}

export function createPreviewPanelFixture(): PreviewPanelFixture {
  const disposeListeners: (() => void)[] = [];
  const messageListeners: ((message: DiagramRendererMessage) => void)[] = [];
  const fixture: PreviewPanelFixture = {
    dispose: () => {
      for (const listener of disposeListeners) {
        listener();
      }
    },
    onDidDispose: (listener) => {
      disposeListeners.push(listener);
      return { dispose: () => {} };
    },
    postedMessages: [],
    receiveMessage: (message) => {
      for (const listener of messageListeners) {
        listener(message);
      }
    },
    reveal: () => {
      fixture.revealCount += 1;
    },
    revealCount: 0,
    webview: {
      asWebviewUri: (uri) => createUri(`vscode-resource:${uri.fsPath}`),
      cspSource: "vscode-resource:",
      html: "",
      onDidReceiveMessage: (listener) => {
        messageListeners.push(listener);
        return { dispose: () => {} };
      },
      options: {},
      postMessage: async (message) => {
        fixture.postedMessages.push(message);
        return true;
      },
    },
  };
  return fixture;
}

export function createPreviewHost(
  panel: PreviewWebviewPanel,
  diagrams: Partial<PreviewPanelHost["diagrams"]> = {},
): PreviewPanelHost {
  return {
    createPanel: () => panel,
    diagrams: {
      refresh: () => {},
      reportRenderFailure: () => {},
      storeImage: async () => {},
      ...diagrams,
    },
    fileUri: (fsPath) => createUri(fsPath),
    getBackground: () => "",
    rendererScriptPath: "/extension/dist/webview/diagram-renderer.js",
    revealPanel: (targetPanel) => {
      targetPanel.reveal();
    },
  };
}

function createUri(value: string): vscode.Uri {
  return { fsPath: value, toString: () => value } as vscode.Uri;
}
