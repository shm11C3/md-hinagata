import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";

import { createPreviewPanelFixture } from "../test/previewFixture.js";
import { resetVscodeMock, vscodeMock } from "../test/vscode.mock.js";
import { activate, deactivate } from "./extension.js";
import { TransformService } from "./services/transformService.js";

function createContext() {
  return {
    subscriptions: [] as Array<{ dispose?: () => void }>,
    extensionUri: vscode.Uri.file("/extension-root"),
  };
}

describe("extension activation", () => {
  beforeEach(() => {
    resetVscodeMock();
  });

  it("wires commands, completion, webview view, and event subscriptions", () => {
    const context = createContext();

    activate(context as never);

    const registeredCommands = [...vscodeMock.state.registeredCommands.keys()];
    expect(registeredCommands).toEqual(
      expect.arrayContaining([
        "md-hinagata.openPreview",
        "md-hinagata.copyGeneratedHtml",
        "md-hinagata.selectTheme",
        "md-hinagata.createThemeFromDefault",
      ]),
    );
    expect(vscodeMock.state.completionProviders).toHaveLength(1);
    expect(vscodeMock.state.webviewViewProviders.size).toBe(1);
    expect(context.subscriptions.length).toBeGreaterThan(4);
  });

  it("reacts to active editor changes without throwing", () => {
    const context = createContext();
    activate(context as never);

    expect(() =>
      vscodeMock.fireActiveTextEditorChange(undefined),
    ).not.toThrow();
  });

  it("ignores text document changes for non-markdown documents", () => {
    const context = createContext();
    activate(context as never);

    expect(() =>
      vscodeMock.fireTextDocumentChange({
        document: {
          languageId: "plaintext",
          uri: vscode.Uri.file("/notes.txt"),
          getText: () => "plain",
        },
      }),
    ).not.toThrow();
  });

  it("handles save events for documents that are not the active theme file", () => {
    const context = createContext();
    activate(context as never);

    expect(() =>
      vscodeMock.fireSaveTextDocument({
        languageId: "css",
        uri: vscode.Uri.file("/styles.css"),
        getText: () => "",
      }),
    ).not.toThrow();
  });

  it("updates an open preview when its background setting changes", async () => {
    const panel = createPreviewPanelFixture();
    vi.mocked(vscode.window.createWebviewPanel).mockReturnValueOnce(
      panel as never,
    );
    vscodeMock.state.activeTextEditor = {
      document: {
        languageId: "markdown",
        uri: vscode.Uri.file("/article.md"),
        getText: () => "# Title",
      },
    };
    activate(createContext() as never);
    await vscodeMock.state.registeredCommands.get(
      "md-hinagata.openPreview",
    )?.();
    expect(panel.webview.html).toContain("<body>");
    expect(panel.webview.html).not.toContain("background-color");

    vscodeMock.changeConfiguration("md-hinagata.previewBackground", "#1b232e");

    expect(panel.webview.html).toContain("body { background-color: #1b232e; }");
    // The document selects the folder whose settings apply.
    const [, scope] =
      vi.mocked(vscode.workspace.getConfiguration).mock.lastCall ?? [];
    expect(String(scope)).toBe("file:///article.md");
  });

  it("shows problems only while the document is open as Markdown", async () => {
    const createDocument = (languageId: string) => ({
      getText: () => "# Title",
      languageId,
      uri: vscode.Uri.file("/article.md"),
    });
    const show = (languageId: string) => {
      const document = createDocument(languageId);
      vscodeMock.state.textDocuments = [document];
      vscodeMock.state.activeTextEditor = { document };
      return document;
    };
    const { problems } = vscodeMock.state;

    // The mocked extension has no WASM module, so the transform has an error.
    const markdown = show("markdown");
    activate(createContext() as never);
    await vi.waitFor(() => expect(problems.size).toBe(1));

    // VS Code reports a language change as closing and opening the document.
    const plaintext = show("plaintext");
    vscodeMock.state.onDidCloseTextDocument.fire(markdown);
    expect(problems.size).toBe(0);
    vscodeMock.state.onDidOpenTextDocument.fire(plaintext);

    show("markdown");
    vscodeMock.state.onDidCloseTextDocument.fire(plaintext);
    vscodeMock.state.onDidOpenTextDocument.fire(markdown);
    await vi.waitFor(() => expect(problems.size).toBe(1));

    vscodeMock.state.textDocuments = [];
    vscodeMock.state.onDidCloseTextDocument.fire(markdown);
    expect(problems.size).toBe(0);
  });

  it("provides the generated HTML and reports its changes", async () => {
    vscodeMock.state.activeTextEditor = {
      document: {
        getText: () => "# Title",
        languageId: "markdown",
        uri: vscode.Uri.file("/article.md"),
      },
    };
    vi.spyOn(TransformService.prototype, "transform").mockResolvedValue({
      diagnostics: [],
      html: "<h1>Title</h1>",
      resolvedCssMode: "style-tag",
      resolvedLineBreakMode: "markdown",
      resolvedThemeId: "default",
    });
    activate(createContext() as never);
    const [scheme, provider] = vi.mocked(
      vscode.workspace.registerTextDocumentContentProvider,
    ).mock.calls[0] as unknown as [string, vscode.TextDocumentContentProvider];
    const changedUris: string[] = [];
    provider.onDidChange?.((uri) => changedUris.push(uri.toString()));

    await vi.waitFor(() => expect(changedUris).toHaveLength(1));

    expect(changedUris[0]?.startsWith(`${scheme}:`)).toBe(true);
    expect(
      provider.provideTextDocumentContent(
        undefined as never,
        undefined as never,
      ),
    ).toBe("<h1>Title</h1>");
    vi.restoreAllMocks();
  });

  it("deactivate is a no-op", () => {
    expect(deactivate()).toBeUndefined();
  });
});
