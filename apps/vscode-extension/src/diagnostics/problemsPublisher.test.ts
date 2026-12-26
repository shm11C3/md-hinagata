import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import type { DiagnosticMessage } from "../services/diagnosticsService.js";
import { DocumentStateService } from "../services/documentStateService.js";
import { ProblemsPublisher } from "./problemsPublisher.js";

const URI = "file:///docs/article.md";
const TEMPLATE = "/theme/templates/h2.hinagata";

describe("ProblemsPublisher", () => {
  it("shows problems at the file and position that need the fix", () => {
    const harness = createHarness();
    const templateError: DiagnosticMessage = {
      code: "template-render-error",
      file: TEMPLATE,
      message: "Unknown value.",
      range: { endColumn: 14, endLine: 3, startColumn: 5, startLine: 3 },
      severity: "error",
      source: "transform",
    };

    harness.apply([
      templateError,
      // The same template fails for every heading.
      { ...templateError },
      { message: "Unknown theme.", source: "theme" },
      { message: "Not rendered.", severity: "info", source: "extension" },
    ]);

    const position = (line: number, character: number) =>
      new vscode.Position(line, character);
    expect(harness.problems).toEqual(
      new Map([
        [
          `file://${TEMPLATE}`,
          [
            {
              code: "template-render-error",
              message: "Unknown value.",
              range: new vscode.Range(position(2, 4), position(2, 13)),
              severity: vscode.DiagnosticSeverity.Error,
              source: "md-hinagata",
            },
          ],
        ],
        [
          URI,
          [
            {
              code: undefined,
              message: "Unknown theme.",
              range: new vscode.Range(position(0, 0), position(0, 0)),
              severity: vscode.DiagnosticSeverity.Warning,
              source: "md-hinagata",
            },
            {
              code: undefined,
              message: "Not rendered.",
              range: new vscode.Range(position(0, 0), position(0, 0)),
              severity: vscode.DiagnosticSeverity.Information,
              source: "md-hinagata",
            },
          ],
        ],
      ]),
    );
  });

  it("keeps problems while the document is transformed again", () => {
    const harness = createHarness();
    harness.apply([{ message: "Unknown theme.", source: "theme" }]);

    harness.stateService.updateMarkdown(URI, "# Edited");
    harness.open(URI);
    expect(harness.problems.size).toBe(1);

    harness.apply([]);
    expect(harness.problems.size).toBe(0);
  });

  it("clears problems when another document becomes current", () => {
    const harness = createHarness();
    harness.apply([{ message: "Unknown theme.", source: "theme" }]);
    harness.open("file:///docs/other.md");
    expect(harness.problems.size).toBe(0);

    harness.apply([{ message: "Unknown theme.", source: "theme" }]);
    harness.stateService.setInactive();
    expect(harness.problems.size).toBe(0);
  });

  it("shows no problems of a closed document", () => {
    const harness = createHarness();
    const diagnostics: DiagnosticMessage[] = [
      { message: "Unknown theme.", source: "theme" },
    ];
    harness.apply(diagnostics);
    harness.publisher.handleClosedDocument("file:///docs/other.md");
    expect(harness.problems.size).toBe(1);

    harness.openDocuments.delete(URI);
    harness.publisher.handleClosedDocument(URI);
    expect(harness.problems.size).toBe(0);

    // Commands still use a closed document and transform it again.
    harness.apply(diagnostics);
    expect(harness.problems.size).toBe(0);
  });

  describe("theme validation results", () => {
    const manifestPath = "/theme/theme.json";
    const other = "/theme/templates/img.hinagata";
    const inFile = (file: string): DiagnosticMessage => ({
      file,
      message: "Problem.",
      source: "transform",
    });
    const validate = (harness: ReturnType<typeof createHarness>) =>
      harness.publisher.showThemeProblems(URI, {
        diagnostics: [inFile(manifestPath), inFile(TEMPLATE), inFile(other)],
        manifestPath,
      });
    const files = (harness: ReturnType<typeof createHarness>) =>
      [...harness.problems.keys()].map((uri) => uri.replace("file://", ""));

    it("are shown with the problems of the document, without duplicates", () => {
      const harness = createHarness();
      harness.apply([inFile(TEMPLATE)]);

      expect(validate(harness)).toBe(true);
      expect(files(harness)).toEqual([TEMPLATE, manifestPath, other]);
      expect(harness.problems.get(`file://${TEMPLATE}`)).toHaveLength(1);

      harness.stateService.updateMarkdown(URI, "# Edited");
      harness.apply([]);
      expect(files(harness)).toEqual([manifestPath, TEMPLATE, other]);
    });

    it("are removed when a saved theme file may have fixed them", () => {
      const harness = createHarness();
      harness.apply([]);
      validate(harness);

      harness.publisher.handleSavedFile("/theme-2/theme.json");
      harness.publisher.handleSavedFile(URI);
      expect(files(harness)).toHaveLength(3);

      harness.publisher.handleSavedFile(TEMPLATE);
      expect(files(harness)).toEqual([other]);

      validate(harness);
      harness.publisher.handleSavedFile(manifestPath);
      expect(files(harness)).toEqual([]);
    });

    it("stay when the document is closed, until another one is current", () => {
      const harness = createHarness();
      harness.apply([]);
      validate(harness);
      harness.openDocuments.delete(URI);
      harness.publisher.handleClosedDocument(URI);
      harness.apply([]);
      expect(files(harness)).toHaveLength(3);

      harness.open("file:///docs/other.md");
      harness.apply([]);
      expect(files(harness)).toEqual([]);
      expect(validate(harness)).toBe(false);
      expect(files(harness)).toEqual([]);
    });
  });
});

function createHarness() {
  const stateService = new DocumentStateService();
  const problems = new Map<string, unknown>();
  const openDocuments = new Set<string>();
  const publisher = new ProblemsPublisher(
    stateService,
    {
      clear: () => problems.clear(),
      set: (uri: vscode.Uri, entries: vscode.Diagnostic[]) => {
        problems.set(
          uri.toString(),
          entries.map((entry) => ({ ...entry })),
        );
      },
    } as never,
    (uri) => openDocuments.has(uri),
  );
  const open = (uri: string) => {
    openDocuments.add(uri);
    stateService.setActiveDocument({
      languageId: "markdown",
      markdown: "# Title",
      uri,
    });
  };
  open(URI);
  return {
    apply: (diagnostics: DiagnosticMessage[]) => {
      stateService.applyTransformResult(
        {
          diagnostics: [],
          html: "",
          resolvedCssMode: "none",
          resolvedLineBreakMode: "markdown",
          resolvedThemeId: "default",
        },
        { diagnostics },
      );
    },
    open,
    openDocuments,
    problems,
    publisher,
    stateService,
  };
}
