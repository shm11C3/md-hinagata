import type * as vscode from "vscode";
import type { ProblemsPublisher } from "../diagnostics/problemsPublisher.js";
import type { DiagramImageService } from "../diagrams/diagramImageService.js";
import type { PreviewPanel } from "../panels/previewPanel.js";
import {
  createActiveDocumentSnapshot,
  type DocumentStateService,
} from "../services/documentStateService.js";
import type { DocumentTransformService } from "../services/documentTransformService.js";
import type { ThemeResolver } from "../services/themeResolver.js";
import type { ThemeValidationService } from "../services/themeValidationService.js";
import type { WorkspaceTrustService } from "../services/workspaceTrustService.js";
import { isRecord } from "../utils/errors.js";
import { getFileUriDirectory } from "../utils/uri.js";
import {
  GENERATED_HTML_SCHEME,
  GENERATED_HTML_URI,
  type GeneratedHtmlView,
} from "../views/generatedHtmlView.js";
import {
  getCurrentMarkdownDocumentUri,
  hasCurrentMarkdownDocument,
  MARKDOWN_REQUIRED_MESSAGE,
  openCurrentMarkdownDocument,
  prepareCurrentMarkdownDocument,
} from "./activeMarkdownDocument.js";
import { COMMAND_IDS } from "./commandIds.js";
import { copyGeneratedHtml } from "./copyGeneratedHtmlCommand.js";
import { createMissingTemplate } from "./createMissingTemplateCommand.js";
import { createThemeFromDefault } from "./createThemeFromDefaultCommand.js";
import { exportDiagramImages } from "./exportDiagramImagesCommand.js";
import { exportFullHtml } from "./exportFullHtmlCommand.js";
import { openGeneratedHtml } from "./openGeneratedHtmlCommand.js";
import { openThemeFile } from "./openThemeFileCommand.js";
import { selectTheme } from "./selectThemeCommand.js";
import { validateTheme } from "./validateThemeCommand.js";

export interface CommandDependencies {
  diagramImageService: Pick<
    DiagramImageService,
    "clearFailures" | "removeUnusedImages"
  >;
  documentStateService: DocumentStateService;
  documentTransformService: Pick<
    DocumentTransformService,
    "refreshActiveDocument" | "refreshDocument" | "transformFullDocument"
  >;
  generatedHtmlView: Pick<GeneratedHtmlView, "refresh">;
  previewPanel: Pick<PreviewPanel, "show">;
  problemsPublisher: Pick<
    ProblemsPublisher,
    "getSaveCount" | "handleSavedFile" | "showThemeProblems"
  >;
  themeResolver: Pick<
    ThemeResolver,
    | "canSelectTheme"
    | "getBundledThemeRoots"
    | "listSelectableThemes"
    | "readTheme"
    | "resolveTheme"
  >;
  themeValidationService: Pick<ThemeValidationService, "validateTheme">;
  workspaceTrustService: WorkspaceTrustService;
}

export type VscodeCommandApi = Pick<
  typeof vscode,
  | "commands"
  | "env"
  | "Range"
  | "Uri"
  | "ViewColumn"
  | "window"
  | "workspace"
  | "WorkspaceEdit"
>;

export function registerCommandsWithApi(
  vscodeApi: VscodeCommandApi,
  context: Pick<vscode.ExtensionContext, "subscriptions">,
  dependencies: CommandDependencies,
): void {
  context.subscriptions.push(
    vscodeApi.commands.registerCommand(COMMAND_IDS.openPreview, () => {
      if (
        !prepareCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
        )
      ) {
        vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
        return undefined;
      }

      dependencies.previewPanel.show();
      return dependencies.documentTransformService.refreshActiveDocument();
    }),
    vscodeApi.commands.registerCommand(COMMAND_IDS.copyGeneratedHtml, () => {
      if (
        !hasCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
        )
      ) {
        vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
        return undefined;
      }

      prepareCurrentMarkdownDocument(
        vscodeApi.window,
        dependencies.documentStateService,
      );

      return copyGeneratedHtml({
        clipboard: vscodeApi.env.clipboard,
        documentStateService: dependencies.documentStateService,
        notifier: vscodeApi.window,
        refreshDocument: (uri) =>
          dependencies.documentTransformService.refreshDocument(uri),
      });
    }),
    vscodeApi.commands.registerCommand(COMMAND_IDS.openGeneratedHtml, () => {
      const documentUri = getCurrentMarkdownDocumentUri(
        vscodeApi.window,
        dependencies.documentStateService,
      );
      if (documentUri === undefined) {
        vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
        return undefined;
      }

      prepareCurrentMarkdownDocument(
        vscodeApi.window,
        dependencies.documentStateService,
      );
      return openGeneratedHtml({
        documentUri,
        notifier: vscodeApi.window,
        refreshDocument: (uri) =>
          dependencies.documentTransformService.refreshDocument(uri),
        showGeneratedHtml: async () => {
          const document = await vscodeApi.workspace.openTextDocument(
            vscodeApi.Uri.parse(GENERATED_HTML_URI),
          );
          // VS Code ignores changes that happen while the document opens.
          dependencies.generatedHtmlView.refresh();
          await vscodeApi.window.showTextDocument(document, {
            preserveFocus: true,
            preview: false,
            viewColumn: getGeneratedHtmlColumn(vscodeApi, documentUri),
          });
        },
      });
    }),
    vscodeApi.commands.registerCommand(COMMAND_IDS.exportDiagramImages, () => {
      if (
        !hasCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
        )
      ) {
        vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
        return undefined;
      }

      // An untrusted workspace refuses the export, so Preview must stay as is.
      const { isTrusted } = dependencies.workspaceTrustService;
      if (isTrusted) {
        prepareCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
        );
      }

      return exportDiagramImages({
        diagramImageService: dependencies.diagramImageService,
        documentStateService: dependencies.documentStateService,
        isTrusted,
        notifier: vscodeApi.window,
        openPreview: () => {
          dependencies.previewPanel.show();
        },
        refreshDocument: (uri) =>
          dependencies.documentTransformService.refreshDocument(uri),
      });
    }),
    vscodeApi.commands.registerCommand(
      COMMAND_IDS.exportFullHtml,
      (args: unknown) => {
        // Preview keeps its content while the dialog is open and on cancel.
        const documentUri = getCurrentMarkdownDocumentUri(
          vscodeApi.window,
          dependencies.documentStateService,
        );
        if (documentUri === undefined) {
          vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
          return undefined;
        }

        return exportFullHtml({
          documentTransformService: {
            transformFullDocument: (uri, fallbackTitle) => {
              prepareCurrentMarkdownDocument(
                vscodeApi.window,
                dependencies.documentStateService,
              );
              return dependencies.documentTransformService.transformFullDocument(
                uri,
                fallbackTitle,
              );
            },
          },
          documentUri,
          isTrusted: dependencies.workspaceTrustService.isTrusted,
          notifier: vscodeApi.window,
          pickTarget: async (defaultPath) => {
            if (isRecord(args) && typeof args.targetUri === "string") {
              return args.targetUri;
            }

            const target = await vscodeApi.window.showSaveDialog({
              ...(defaultPath === undefined
                ? {}
                : { defaultUri: vscodeApi.Uri.file(defaultPath) }),
              filters: { HTML: ["html", "htm"] },
              title: "Export Full HTML",
            });
            return target?.toString();
          },
          writeFile: (targetUri, content) =>
            vscodeApi.workspace.fs.writeFile(
              vscodeApi.Uri.parse(targetUri),
              new TextEncoder().encode(content),
            ),
        });
      },
    ),
    vscodeApi.commands.registerCommand(
      COMMAND_IDS.openThemeFile,
      (filePath: unknown) =>
        openThemeFile(
          dependencies.documentStateService,
          {
            open: async (targetPath) => {
              const document = await vscodeApi.workspace.openTextDocument(
                vscodeApi.Uri.file(targetPath),
              );
              await vscodeApi.window.showTextDocument(document, {
                preview: false,
              });
            },
          },
          filePath,
        ),
    ),
    vscodeApi.commands.registerCommand(
      COMMAND_IDS.selectTheme,
      async (themeId: unknown) => {
        const document = await openCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
          {
            openTextDocument: async (uri) =>
              vscodeApi.workspace.openTextDocument(vscodeApi.Uri.parse(uri)),
          },
        );
        if (document === undefined) {
          vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
          return undefined;
        }

        return selectTheme({
          document: {
            getText: () => document.getText(),
            replaceText: async (source) => {
              const edit = new vscodeApi.WorkspaceEdit();
              edit.replace(
                document.uri,
                new vscodeApi.Range(
                  document.positionAt(0),
                  document.positionAt(document.getText().length),
                ),
                source,
              );
              return vscodeApi.workspace.applyEdit(edit);
            },
          },
          documentDirectory: getFileUriDirectory(document.uri.toString()),
          documentStateService: dependencies.documentStateService,
          notifier: vscodeApi.window,
          picker: {
            showQuickPick: async (items, options) =>
              vscodeApi.window.showQuickPick(items, options),
          },
          refreshActiveDocument: () => {
            dependencies.documentStateService.setActiveDocument(
              createActiveDocumentSnapshot(document),
            );
            return dependencies.documentTransformService.refreshActiveDocument();
          },
          themeId,
          themeResolver: dependencies.themeResolver,
          workspaceTrustService: dependencies.workspaceTrustService,
        });
      },
    ),
    vscodeApi.commands.registerCommand(COMMAND_IDS.validateTheme, () => {
      const documentUri = getCurrentMarkdownDocumentUri(
        vscodeApi.window,
        dependencies.documentStateService,
      );
      if (documentUri === undefined) {
        vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
        return undefined;
      }

      prepareCurrentMarkdownDocument(
        vscodeApi.window,
        dependencies.documentStateService,
      );
      return validateTheme({
        documentUri,
        getRevision: () => {
          const { markdown } = dependencies.documentStateService.getState();
          return `${dependencies.problemsPublisher.getSaveCount()}:${markdown}`;
        },
        isTrusted: dependencies.workspaceTrustService.isTrusted,
        notifier: vscodeApi.window,
        openProblems: () =>
          vscodeApi.commands.executeCommand("workbench.actions.view.problems"),
        refreshDocument: (uri) =>
          dependencies.documentTransformService.refreshDocument(uri),
        showThemeProblems: (uri, validation) =>
          dependencies.problemsPublisher.showThemeProblems(uri, validation),
        themeValidationService: dependencies.themeValidationService,
      });
    }),
    vscodeApi.commands.registerCommand(
      COMMAND_IDS.createMissingTemplate,
      (args: unknown) => {
        const documentUri = getCurrentMarkdownDocumentUri(
          vscodeApi.window,
          dependencies.documentStateService,
        );
        if (documentUri === undefined) {
          vscodeApi.window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
          return undefined;
        }

        prepareCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
        );
        return createMissingTemplate({
          args,
          documentUri,
          hasUnsavedChanges: (filePath) =>
            vscodeApi.workspace.textDocuments.some(
              ({ isDirty, uri }) => isDirty && uri.fsPath === filePath,
            ),
          isTrusted: dependencies.workspaceTrustService.isTrusted,
          notifier: vscodeApi.window,
          onManifestChanged: (manifestPath) =>
            dependencies.problemsPublisher.handleSavedFile(manifestPath),
          openFile: async (filePath) =>
            vscodeApi.window.showTextDocument(
              await vscodeApi.workspace.openTextDocument(
                vscodeApi.Uri.file(filePath),
              ),
              { preview: false },
            ),
          pickTemplates: (items) =>
            vscodeApi.window.showQuickPick(items, {
              canPickMany: true,
              placeHolder:
                "Select the templates to copy from the default theme",
            }),
          refreshDocument: (uri) =>
            dependencies.documentTransformService.refreshDocument(uri),
          themeResolver: dependencies.themeResolver,
        });
      },
    ),
    vscodeApi.commands.registerCommand(
      COMMAND_IDS.createThemeFromDefault,
      async (args: unknown) => {
        const document = await openCurrentMarkdownDocument(
          vscodeApi.window,
          dependencies.documentStateService,
          {
            openTextDocument: async (uri) =>
              vscodeApi.workspace.openTextDocument(vscodeApi.Uri.parse(uri)),
          },
        );

        return createThemeFromDefault({
          args,
          defaultThemeRoots: dependencies.themeResolver.getBundledThemeRoots(),
          document:
            document === undefined
              ? undefined
              : {
                  getText: () => document.getText(),
                  replaceText: async (source) => {
                    const edit = new vscodeApi.WorkspaceEdit();
                    edit.replace(
                      document.uri,
                      new vscodeApi.Range(
                        document.positionAt(0),
                        document.positionAt(document.getText().length),
                      ),
                      source,
                    );
                    return vscodeApi.workspace.applyEdit(edit);
                  },
                },
          documentStateService: dependencies.documentStateService,
          fileOpener: {
            open: async (filePath) => {
              const document = await vscodeApi.workspace.openTextDocument(
                vscodeApi.Uri.file(filePath),
              );
              await vscodeApi.window.showTextDocument(document, {
                preview: false,
              });
            },
          },
          notifier: vscodeApi.window,
          picker: {
            showInputBox: async (options) =>
              vscodeApi.window.showInputBox(options),
            showQuickPick: async (items, options) =>
              vscodeApi.window.showQuickPick(items, options),
          },
          refreshActiveDocument: () => {
            if (document === undefined) {
              return Promise.resolve(undefined);
            }

            dependencies.documentStateService.setActiveDocument(
              createActiveDocumentSnapshot(document),
            );
            return dependencies.documentTransformService.refreshActiveDocument();
          },
          workspaceFolders: vscodeApi.workspace.workspaceFolders,
          workspaceTrustService: dependencies.workspaceTrustService,
        });
      },
    ),
  );
}

/** The group that has the view, or the one beside the Markdown editor. */
function getGeneratedHtmlColumn(
  { ViewColumn, window }: VscodeCommandApi,
  documentUri: string,
): vscode.ViewColumn {
  const openGroup = window.tabGroups.all.find(({ tabs }) =>
    tabs.some(
      ({ input }) =>
        isRecord(input) &&
        isRecord(input.uri) &&
        input.uri.scheme === GENERATED_HTML_SCHEME,
    ),
  );
  if (openGroup !== undefined) {
    return openGroup.viewColumn;
  }
  const markdownColumn = window.visibleTextEditors.find(
    ({ document }) => document.uri.toString() === documentUri,
  )?.viewColumn;
  return markdownColumn === undefined ? ViewColumn.Beside : markdownColumn + 1;
}
