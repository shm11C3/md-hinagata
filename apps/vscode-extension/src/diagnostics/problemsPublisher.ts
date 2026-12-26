import * as vscode from "vscode";

import type { DiagnosticMessage } from "../services/diagnosticsService.js";
import type {
  DocumentState,
  DocumentStateService,
} from "../services/documentStateService.js";

const DIAGNOSTIC_SOURCE = "md-hinagata";

/**
 * Shows the diagnostics of the current Markdown document in the Problems panel,
 * at the file where the author has to fix them.
 */
export class ProblemsPublisher implements vscode.Disposable {
  #documentUri: string | undefined;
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
    if (uri === this.#documentUri) {
      this.clear();
    }
  }

  public dispose(): void {
    this.#subscription.dispose();
    this.clear();
  }

  private update(state: DocumentState): void {
    const { diagnostics, isStale, status, uri } = state;
    if (status !== "active" || uri === undefined || !this.isDocumentOpen(uri)) {
      this.clear();
      return;
    }
    if (uri !== this.#documentUri) {
      this.clear();
      this.#documentUri = uri;
    }
    // Keep the previous problems until the new result, so they do not flicker.
    if (isStale) {
      return;
    }

    this.collection.clear();
    for (const [target, problems] of groupByFile(diagnostics)) {
      this.collection.set(
        target === undefined ? vscode.Uri.parse(uri) : vscode.Uri.file(target),
        problems.map(toProblem),
      );
    }
  }

  private clear(): void {
    this.#documentUri = undefined;
    this.collection.clear();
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
