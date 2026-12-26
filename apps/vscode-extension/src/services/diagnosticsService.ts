import type { DiagnosticRange } from "./transformService.js";

export type DiagnosticMessageSeverity = "error" | "warning" | "info";

export interface DiagnosticMessage {
  code?: string;
  /**
   * Absolute path of the theme file that needs the fix. Without it, the
   * diagnostic is about the Markdown document.
   */
  file?: string;
  message: string;
  range?: DiagnosticRange;
  severity?: DiagnosticMessageSeverity;
  source: "extension" | "theme" | "transform";
}

export class DiagnosticsService {
  #diagnostics: DiagnosticMessage[] = [];

  public getDiagnostics(): readonly DiagnosticMessage[] {
    return this.#diagnostics.map(cloneDiagnosticMessage);
  }

  public replaceDiagnostics(diagnostics: readonly DiagnosticMessage[]): void {
    this.#diagnostics = diagnostics.map(cloneDiagnosticMessage);
  }

  public dispose(): void {
    this.#diagnostics = [];
  }
}

export function formatDiagnostic({
  code,
  message,
}: Pick<DiagnosticMessage, "code" | "message">): string {
  return code === undefined ? message : `${code}: ${message}`;
}

function cloneDiagnosticMessage(
  diagnostic: DiagnosticMessage,
): DiagnosticMessage {
  return { ...diagnostic };
}
