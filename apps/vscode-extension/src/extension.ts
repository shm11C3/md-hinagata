import path from "node:path";
import mermaidPackage from "mermaid/package.json" with { type: "json" };
import * as vscode from "vscode";

import { registerCommands } from "./commands/index.js";
import { ProblemsPublisher } from "./diagnostics/problemsPublisher.js";
import { DiagramImageService } from "./diagrams/diagramImageService.js";
import { registerFrontmatterCompletionProvider } from "./frontmatter/frontmatterCompletionProvider.js";
import type { DiagramImageFormat } from "./panels/previewMessages.js";
import {
  PREVIEW_BASE_OPTIONS,
  PREVIEW_PANEL_TITLE,
  PREVIEW_PANEL_VIEW_TYPE,
  PreviewPanel,
} from "./panels/previewPanel.js";
import { updateActiveEditorState } from "./services/activeEditorState.js";
import { DiagnosticsService } from "./services/diagnosticsService.js";
import { DocumentStateService } from "./services/documentStateService.js";
import { DocumentTransformService } from "./services/documentTransformService.js";
import { ThemeFileRefreshService } from "./services/themeFileRefreshService.js";
import { ThemeResolver } from "./services/themeResolver.js";
import { ThemeValidationService } from "./services/themeValidationService.js";
import {
  createWasmModuleLoader,
  TransformService,
} from "./services/transformService.js";
import { WorkspaceTrustService } from "./services/workspaceTrustService.js";
import { debounce } from "./utils/debounce.js";
import {
  GENERATED_HTML_SCHEME,
  GENERATED_HTML_URI,
  GeneratedHtmlView,
} from "./views/generatedHtmlView.js";
import {
  THEME_MANAGER_VIEW_ID,
  ThemeEditorViewProvider,
} from "./views/themeEditorViewProvider.js";

const DIAGRAM_IMAGE_FORMAT_SETTING = "md-hinagata.diagramImageFormat";
const PREVIEW_BACKGROUND_SETTING = "md-hinagata.previewBackground";

export function activate(context: vscode.ExtensionContext): void {
  const documentStateService = new DocumentStateService();
  const diagnosticsService = new DiagnosticsService();
  const themeResolver = new ThemeResolver(context.extensionUri, {
    workspaceFolders: () => vscode.workspace.workspaceFolders,
  });
  const transformService = new TransformService(
    createWasmModuleLoader(context.extensionUri),
  );
  const workspaceTrustService = new WorkspaceTrustService(
    () => vscode.workspace.isTrusted,
  );
  const diagramImageService = new DiagramImageService({
    getFormat: readDiagramImageFormat,
    isTrusted: () => workspaceTrustService.isTrusted,
    rendererVersion: mermaidPackage.version,
  });
  const documentTransformService = new DocumentTransformService(
    documentStateService,
    themeResolver,
    transformService,
    workspaceTrustService,
    diagramImageService,
  );
  const refreshActiveDocument = (): void => {
    void documentTransformService.refreshActiveDocument();
  };
  const previewPanel = new PreviewPanel(documentStateService, {
    createPanel: () =>
      vscode.window.createWebviewPanel(
        PREVIEW_PANEL_VIEW_TYPE,
        PREVIEW_PANEL_TITLE,
        vscode.ViewColumn.Beside,
        {
          ...PREVIEW_BASE_OPTIONS,
          retainContextWhenHidden: true,
        },
      ),
    diagrams: {
      refresh: refreshActiveDocument,
      reportRenderFailure: (key, failure) => {
        diagramImageService.reportRenderFailure(key, failure);
      },
      storeImage: (documentUri, format, key, data) =>
        diagramImageService.storeImage(documentUri, format, key, data),
    },
    fileUri: (fsPath) => vscode.Uri.file(fsPath),
    getBackground: readPreviewBackground,
    rendererScriptPath: path.join(
      context.extensionUri.fsPath,
      "dist",
      "webview",
      "diagram-renderer.js",
    ),
    revealPanel: (panel) => {
      panel.reveal(vscode.ViewColumn.Beside);
    },
  });
  const themeEditorViewProvider = new ThemeEditorViewProvider(
    documentStateService,
    diagnosticsService,
    workspaceTrustService,
  );

  const generatedHtmlChange = new vscode.EventEmitter<vscode.Uri>();
  const generatedHtmlView = new GeneratedHtmlView(documentStateService, () => {
    generatedHtmlChange.fire(vscode.Uri.parse(GENERATED_HTML_URI));
  });

  const problemsCollection =
    vscode.languages.createDiagnosticCollection("md-hinagata");
  const problemsPublisher = new ProblemsPublisher(
    documentStateService,
    problemsCollection,
    (uri) =>
      vscode.workspace.textDocuments.some(
        (document) =>
          document.languageId === "markdown" && document.uri.toString() === uri,
      ),
  );

  registerCommands(context, {
    diagramImageService,
    documentStateService,
    documentTransformService,
    generatedHtmlView,
    previewPanel,
    problemsPublisher,
    themeResolver,
    themeValidationService: new ThemeValidationService(
      themeResolver,
      transformService,
      workspaceTrustService,
    ),
    workspaceTrustService,
  });
  registerFrontmatterCompletionProvider(context, {
    themeResolver,
    workspaceTrustService,
  });
  updateActiveEditorState(documentStateService, vscode.window.activeTextEditor);
  refreshActiveDocument();

  const debouncedRefreshActiveDocument = debounce(refreshActiveDocument, 150);
  const themeFileRefreshService = new ThemeFileRefreshService(
    documentStateService,
    refreshActiveDocument,
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      updateActiveEditorState(documentStateService, editor);
      refreshActiveDocument();
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (
        !isActiveMarkdownDocumentChange(documentStateService, event.document)
      ) {
        return;
      }

      documentStateService.updateMarkdown(
        event.document.uri.toString(),
        event.document.getText(),
      );
      debouncedRefreshActiveDocument();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(DIAGRAM_IMAGE_FORMAT_SETTING)) {
        refreshActiveDocument();
      }
      if (event.affectsConfiguration(PREVIEW_BACKGROUND_SETTING)) {
        previewPanel.render();
      }
    }),
    // Changing the language of a document closes and opens it, without an
    // active editor event.
    vscode.workspace.onDidOpenTextDocument((document) => {
      const editor = vscode.window.activeTextEditor;
      if (editor?.document.uri.toString() === document.uri.toString()) {
        updateActiveEditorState(documentStateService, editor);
        refreshActiveDocument();
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      problemsPublisher.handleClosedDocument(document.uri.toString());
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      problemsPublisher.handleSavedFile(document.uri.fsPath);
      themeFileRefreshService.refreshIfCurrentThemeFile(document);
    }),
    vscode.window.registerWebviewViewProvider(
      THEME_MANAGER_VIEW_ID,
      themeEditorViewProvider,
    ),
    vscode.workspace.registerTextDocumentContentProvider(
      GENERATED_HTML_SCHEME,
      {
        onDidChange: generatedHtmlChange.event,
        provideTextDocumentContent: () =>
          generatedHtmlView.provideTextDocumentContent(),
      },
    ),
    generatedHtmlChange,
    generatedHtmlView,
    problemsPublisher,
    problemsCollection,
    documentStateService,
    diagnosticsService,
    themeResolver,
    transformService,
    workspaceTrustService,
    previewPanel,
    themeEditorViewProvider,
  );
}

export function deactivate(): void {}

function readDiagramImageFormat(documentUri: string): DiagramImageFormat {
  const format = vscode.workspace
    .getConfiguration(undefined, vscode.Uri.parse(documentUri))
    .get<string>(DIAGRAM_IMAGE_FORMAT_SETTING);
  return format === "svg" ? "svg" : "png";
}

function readPreviewBackground(documentUri: string | undefined): string {
  const background = vscode.workspace
    .getConfiguration(
      undefined,
      documentUri === undefined ? undefined : vscode.Uri.parse(documentUri),
    )
    .get<unknown>(PREVIEW_BACKGROUND_SETTING);
  return typeof background === "string" ? background : "";
}

function isActiveMarkdownDocumentChange(
  documentStateService: DocumentStateService,
  document: vscode.TextDocument,
): boolean {
  if (document.languageId !== "markdown") {
    return false;
  }

  const state = documentStateService.getState();
  return state.status === "active" && state.uri === document.uri.toString();
}
