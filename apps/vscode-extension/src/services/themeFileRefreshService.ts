import path from "node:path";

import type {
  DocumentState,
  DocumentStateService,
} from "./documentStateService.js";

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

/**
 * Whether the theme of the current Markdown document uses the file, or has a
 * problem in it. A broken `theme.json` is not one of the resolved theme files.
 */
export function isCurrentThemeFile(
  state: DocumentState,
  filePath: string,
): boolean {
  const normalizedPath = normalizeFilePath(filePath);
  return (
    state.status === "active" &&
    (state.currentThemeFiles.some(
      (file) => normalizeFilePath(file.path) === normalizedPath,
    ) ||
      state.diagnostics.some(
        ({ file }) =>
          file !== undefined && normalizeFilePath(file) === normalizedPath,
      ))
  );
}

function normalizeFilePath(filePath: string): string {
  return path.normalize(filePath);
}
