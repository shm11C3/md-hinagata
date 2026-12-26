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

    // Commands use a focused Markdown editor, so Preview follows it as well.
    updateActiveEditorState(documentStateService, {
      document: { ...template, languageId: "markdown" },
    });
    expect(documentStateService.getState().uri).toBe(template.uri.toString());
  });

  it("keeps the document while its generated HTML is focused", () => {
    const documentStateService = new DocumentStateService();
    documentStateService.setActiveDocument({
      languageId: "markdown",
      markdown: "# Title",
      uri: "file:///article.md",
    });

    updateActiveEditorState(documentStateService, {
      document: {
        getText: () => "<h1>Title</h1>",
        languageId: "html",
        uri: {
          fsPath: "/Generated HTML.html",
          scheme: "md-hinagata-html",
          toString: () => "md-hinagata-html:/Generated%20HTML.html",
        },
      },
    });

    expect(documentStateService.getState().uri).toBe("file:///article.md");
  });

  it("keeps the document while a theme with a problem is fixed", () => {
    const documentStateService = new DocumentStateService();
    const focus = (filePath: string) =>
      updateActiveEditorState(documentStateService, {
        document: {
          getText: () => "",
          languageId: "plaintext",
          uri: { fsPath: filePath, toString: () => `file://${filePath}` },
        },
      });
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
          {
            file: "/themes/custom/theme.json",
            message: "Invalid manifest.",
            source: "theme",
          },
        ],
      },
    );

    focus("/themes/custom/theme.json");
    focus("/themes/custom/templates/missing.hinagata");
    expect(documentStateService.getState().status).toBe("active");

    focus("/themes/custom-2/theme.json");
    expect(documentStateService.getState().status).toBe("inactive");
  });
});
