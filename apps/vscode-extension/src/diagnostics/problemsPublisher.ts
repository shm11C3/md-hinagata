import path from "node:path";
import * as vscode from "vscode";

import type { DiagnosticMessage } from "../services/diagnosticsService.js";
import type {
  DocumentState,
  DocumentStateService,
} from "../services/documentStateService.js";
import type { ThemeValidation } from "../services/themeValidationService.js";

const DIAGNOSTIC_SOURCE = "md-hinagata";
const NO_THEME_PROBLEMS: ThemeProblems = {
  diagnostics: [],
  manifestPath: undefined,
};

type ThemeProblems = Pick<ThemeValidation, "diagnostics" | "manifestPath">;

/**
 * Shows the diagnostics of the current Markdown document in the Problems panel,
 * at the file where the author has to fix them. The results of a theme
 * validation are shown next to them until another document becomes current.
 */
export class ProblemsPublisher implements vscode.Disposable {
  #currentUri: string | undefined;
  #documentProblems: readonly DiagnosticMessage[] = [];
  #saveCount = 0;
  #themeProblems = NO_THEME_PROBLEMS;
  readonly #subscription: vscode.Disposable;

  public constructor(
    documentStateService: DocumentStateService,
    private readonly collection: vscode.DiagnosticCollection,
    /** The state outlives a closed document, but its problems must not. */
    private readonly isDocumentOpen: (uri: string) => boolean,
  ) {
    this.#subscription = documentStateService.subscribe((state) =>
      this.update(state),
    );
  }

  public handleClosedDocument(uri: string): void {
    if (uri === this.#currentUri) {
      this.#documentProblems = [];
      this.publish();
    }
  }

  /** Changes when a file is saved, which can outdate a running validation. */
  public getSaveCount(): number {
    return this.#saveCount;
  }

  /** Returns false when the document is no longer the current one. */
  public showThemeProblems(uri: string, problems: ThemeProblems): boolean {
    if (uri !== this.#currentUri) {
      return false;
    }
    this.#themeProblems = problems;
    this.publish();
    return true;
  }

  /**
   * A validation runs only on request, so results that a saved theme file may
   * have fixed are removed. Any theme file can fix a problem of `theme.json`,
   * and `theme.json` can change every template.
   */
  public handleSavedFile(filePath: string): void {
    this.#saveCount += 1;
    const { diagnostics, manifestPath } = this.#themeProblems;
    const savedPath = path.normalize(filePath);
    if (
      manifestPath === undefined ||
      !savedPath.startsWith(`${path.dirname(manifestPath)}${path.sep}`)
    ) {
      return;
    }
    this.#themeProblems = {
      diagnostics:
        savedPath === manifestPath
          ? []
          : diagnostics.filter(
              ({ file }) => file !== savedPath && file !== manifestPath,
            ),
      manifestPath,
    };
    this.publish();
  }

  public dispose(): void {
    this.#subscription.dispose();
    this.clear();
  }

  private update(state: DocumentState): void {
    const { diagnostics, isStale, status, uri } = state;
    if (status !== "active" || uri === undefined) {
      this.clear();
      return;
    }
    if (uri !== this.#currentUri) {
      this.clear();
      this.#currentUri = uri;
    }
    if (!this.isDocumentOpen(uri)) {
      this.#documentProblems = [];
    } else if (isStale) {
      // Keep the previous problems until the new result, so they do not flicker.
      return;
    } else {
      this.#documentProblems = diagnostics;
    }
    this.publish();
  }

  private publish(): void {
    const uri = this.#currentUri;
    this.collection.clear();
    if (uri === undefined) {
      return;
    }
    const problems = [
      ...this.#documentProblems,
      ...this.#themeProblems.diagnostics,
    ];
    for (const [target, fileProblems] of groupByFile(problems)) {
      this.collection.set(
        target === undefined ? vscode.Uri.parse(uri) : vscode.Uri.file(target),
        fileProblems.map(toProblem),
      );
    }
  }

  private clear(): void {
    this.#currentUri = undefined;
    this.#documentProblems = [];
    this.#themeProblems = NO_THEME_PROBLEMS;
    this.publish();
  }
}

/** Groups by file. A template that fails for many elements is listed once. */
function groupByFile(
  diagnostics: readonly DiagnosticMessage[],
): Map<string | undefined, DiagnosticMessage[]> {
  const groups = new Map<string | undefined, DiagnosticMessage[]>();
  const seen = new Set<string>();
  for (const diagnostic of diagnostics) {
    const { code, file, message, range } = diagnostic;
    const key = JSON.stringify([code, file, message, range]);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    groups.set(file, [...(groups.get(file) ?? []), diagnostic]);
  }
  return groups;
}

function toProblem({
  code,
  message,
  range,
  severity,
}: DiagnosticMessage): vscode.Diagnostic {
  const problem = new vscode.Diagnostic(
    toEditorRange(range),
    message,
    toProblemSeverity(severity),
  );
  problem.code = code;
  problem.source = DIAGNOSTIC_SOURCE;
  return problem;
}

/** VS Code counts from zero. Its columns are UTF-16 code units as well. */
function toEditorRange(range: DiagnosticMessage["range"]): vscode.Range {
  return range === undefined
    ? new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0))
    : new vscode.Range(
        new vscode.Position(range.startLine - 1, range.startColumn - 1),
        new vscode.Position(range.endLine - 1, range.endColumn - 1),
      );
}

function toProblemSeverity(
  severity: DiagnosticMessage["severity"],
): vscode.DiagnosticSeverity {
  switch (severity) {
    case "error":
      return vscode.DiagnosticSeverity.Error;
    case "info":
      return vscode.DiagnosticSeverity.Information;
    default:
      return vscode.DiagnosticSeverity.Warning;
  }
}
