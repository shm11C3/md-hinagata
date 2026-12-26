import { describe, expect, it, vi } from "vitest";

import { updateActiveEditorState } from "./activeEditorState.js";
import { DocumentStateService } from "./documentStateService.js";
import { ThemeFileRefreshService } from "./themeFileRefreshService.js";

describe("active editor state", () => {
  it("keeps the current Markdown state when focus moves away from a text editor", () => {
    const documentStateService = new DocumentStateService();
    updateActiveEditorState(documentStateService, {
      document: {
        getText: () => "# Title",
        languageId: "markdown",
        uri: {
          fsPath: "/article.md",
          toString: () => "file:///article.md",
        },
      },
    });
    documentStateService.applyTransformResult({
      diagnostics: [],
      html: "<h1>Title</h1>",
      resolvedCssMode: "style-tag",
      resolvedLineBreakMode: "markdown",
      resolvedThemeId: "default",
    });

    updateActiveEditorState(documentStateService, undefined);

    expect(documentStateService.getState()).toMatchObject({
      generatedHtml: "<h1>Title</h1>",
      status: "active",
      uri: "file:///article.md",
    });
  });

  it("clears the current Markdown state when a non-Markdown editor is active", () => {
    const documentStateService = new DocumentStateService();
    updateActiveEditorState(documentStateService, {
      document: {
        getText: () => "# Title",
        languageId: "markdown",
        uri: {
          fsPath: "/article.md",
          toString: () => "file:///article.md",
        },
      },
    });

    updateActiveEditorState(documentStateService, {
      document: {
        getText: () => "plain text",
        languageId: "plaintext",
        uri: {
          fsPath: "/notes.txt",
          toString: () => "file:///notes.txt",
        },
      },
    });

    expect(documentStateService.getState()).toMatchObject({
      generatedHtml: "",
      status: "inactive",
    });
  });

  it("keeps the document while one of its theme files is edited", () => {
    const documentStateService = new DocumentStateService();
    const template = {
      getText: () => "<p>{{{inner_html}}}</p>",
      languageId: "hinagata",
      uri: {
        fsPath: "/theme/templates/p.hinagata",
        toString: () => "file:///theme/templates/p.hinagata",
      },
    };
    documentStateService.setActiveDocument({
      languageId: "markdown",
      markdown: "# Title",
      uri: "file:///article.md",
    });
    documentStateService.applyTransformResult(
      {
        diagnostics: [],
        html: "<h1>Title</h1>",
        resolvedCssMode: "style-tag",
        resolvedLineBreakMode: "markdown",
        resolvedThemeId: "default",
      },
      {
        themeFiles: [
          {
            kind: "template",
            label: "p.hinagata",
            path: template.uri.fsPath,
            templateKey: "p",
          },
        ],
      },
    );
    const refresh = vi.fn();

    updateActiveEditorState(documentStateService, { document: template });

    expect(documentStateService.getState()).toMatchObject({
      generatedHtml: "<h1>Title</h1>",
      status: "active",
      uri: "file:///article.md",
    });
    expect(
      new ThemeFileRefreshService(
        documentStateService,
        refresh,
      ).refreshIfCurrentThemeFile(template),
    ).toBe(true);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("keeps the document while a broken theme file is fixed", () => {
    const documentStateService = new DocumentStateService();
    const manifestPath = "/theme/theme.json";
    documentStateService.setActiveDocument({
      languageId: "markdown",
      markdown: "# Title",
      uri: "file:///article.md",
    });
    documentStateService.applyTransformResult(
      {
        diagnostics: [],
        html: "<h1>Title</h1>",
        resolvedCssMode: "style-tag",
        resolvedLineBreakMode: "markdown",
        resolvedThemeId: "default",
      },
      {
        diagnostics: [
          { file: manifestPath, message: "Invalid manifest.", source: "theme" },
        ],
      },
    );

    updateActiveEditorState(documentStateService, {
      document: {
        getText: () => "{",
        languageId: "json",
        uri: { fsPath: manifestPath, toString: () => `file://${manifestPath}` },
      },
    });

    expect(documentStateService.getState().status).toBe("active");
  });
});
