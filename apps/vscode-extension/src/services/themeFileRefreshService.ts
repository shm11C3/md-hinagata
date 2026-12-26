import path from "node:path";

import type { DiagnosticMessage } from "./diagnosticsService.js";
import type { DocumentStateService } from "./documentStateService.js";

export interface ThemeFileDocumentSnapshot {
  uri: {
    fsPath: string;
  };
}

export type ThemeFileRefreshCallback = () => void | Promise<void>;
export type ThemeFileRefreshErrorHandler = (error: unknown) => void;

export class ThemeFileRefreshService {
  public constructor(
    private readonly documentStateService: DocumentStateService,
    private readonly refreshActiveDocument: ThemeFileRefreshCallback,
    private readonly handleRefreshError: ThemeFileRefreshErrorHandler = () => {},
  ) {}

  public refreshIfCurrentThemeFile(
    document: ThemeFileDocumentSnapshot,
  ): boolean {
    const state = this.documentStateService.getState();
    if (!isCurrentThemeFile(state, document.uri.fsPath)) {
      return false;
    }

    try {
      const refresh = this.refreshActiveDocument();
      if (refresh !== undefined) {
        void refresh.catch((error: unknown) => {
          this.handleRefreshError(error);
        });
      }
    } catch (error) {
      this.handleRefreshError(error);
    }
    return true;
  }
}

export interface CurrentThemeFilesState {
  currentThemeFiles?: readonly { path: string }[];
  diagnostics?: readonly Pick<DiagnosticMessage, "file" | "source">[];
  status: "active" | "inactive";
}

/**
 * Whether the file belongs to the theme of the current Markdown document. A
 * theme with a problem may have no resolved files, or lack the file that is
 * being created, so every file in its directory counts.
 */
export function isCurrentThemeFile(
  state: CurrentThemeFilesState,
  filePath: string,
): boolean {
  if (state.status !== "active") {
    return false;
  }

  const normalizedPath = normalizeFilePath(filePath);
  return (
    state.currentThemeFiles?.some(
      (file) => normalizeFilePath(file.path) === normalizedPath,
    ) === true ||
    state.diagnostics?.some(
      ({ file, source }) =>
        source === "theme" &&
        file !== undefined &&
        normalizedPath.startsWith(
          `${normalizeFilePath(path.dirname(file))}${path.sep}`,
        ),
    ) === true
  );
}

function normalizeFilePath(filePath: string): string {
  return path.normalize(filePath);
}
