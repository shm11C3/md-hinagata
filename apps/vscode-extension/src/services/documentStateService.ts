import path from "node:path";

import type { Disposable } from "vscode";

import type { DiagramImageResolution } from "../diagrams/diagramImageService.js";
import {
  type DiagnosticMessage,
  formatDiagnostic,
} from "./diagnosticsService.js";
import type { ThemeFileReference } from "./themeResolver.js";
import type {
  CssOutputMode,
  LineBreakMode,
  ParsedFrontmatter,
  TransformDiagnostic,
  TransformResponse,
} from "./transformService.js";

export const DEFAULT_THEME_ID = "default";

export type DocumentStateStatus = "active" | "inactive";

export interface ActiveDocumentSnapshot {
  languageId: string;
  markdown: string;
  uri: string;
}

export interface TextDocumentSnapshotSource {
  getText(): string;
  languageId: string;
  uri: {
    toString(): string;
  };
}

export interface DocumentState {
  css?: string;
  currentTheme: string;
  currentThemeFiles: readonly ThemeFileReference[];
  diagnostics: readonly DiagnosticMessage[];
  /** Set only for documents with `hinagata.diagrams: image`. */
  diagramImages?: DiagramImageState;
  frontmatter?: ParsedFrontmatter;
  generatedHtml: string;
  isStale: boolean;
  lastTransformedAt?: number;
  markdown?: string;
  resolvedCssMode?: CssOutputMode;
  resolvedLineBreakMode?: LineBreakMode;
  resolvedThemeId?: string;
  status: DocumentStateStatus;
  transformFailed: boolean;
  uri?: string;
}

/**
 * A state whose results belong to its Markdown and come from a successful
 * transform. Only `asCurrentDocument` creates it.
 */
export type CurrentDocumentState = DocumentState & {
  isStale: false;
  markdown: string;
  status: "active";
  transformFailed: false;
  uri: string;
};

export type DiagramImageState = Pick<
  DiagramImageResolution,
  "directory" | "format" | "pending"
>;

export interface ApplyTransformOptions {
  diagnostics?: readonly DiagnosticMessage[];
  diagramImages?: DiagramImageState;
  expectedUri?: string;
  themeFiles?: readonly ThemeFileReference[];
  /** Directory that the files of transform diagnostics are relative to. */
  themeRootPath?: string;
  transformedAt?: number;
}

export type DocumentStateListener = (state: DocumentState) => void;

export class DocumentStateService {
  #listeners = new Set<DocumentStateListener>();
  #state = createInactiveState();

  public getState(): DocumentState {
    return cloneDocumentState(this.#state);
  }

  public subscribe(listener: DocumentStateListener): Disposable {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  public setActiveDocument(document: ActiveDocumentSnapshot): DocumentState {
    if (document.languageId !== "markdown") {
      return this.setInactive();
    }

    this.#state = {
      ...this.#state,
      css: undefined,
      currentThemeFiles: [],
      diagnostics: [],
      diagramImages: undefined,
      frontmatter: undefined,
      generatedHtml: "",
      isStale: true,
      lastTransformedAt: undefined,
      markdown: document.markdown,
      resolvedCssMode: undefined,
      resolvedLineBreakMode: undefined,
      resolvedThemeId: undefined,
      status: "active",
      transformFailed: false,
      uri: document.uri,
    };
    this.notify();
    return this.getState();
  }

  public updateMarkdown(uri: string, markdown: string): DocumentState {
    if (this.#state.status !== "active" || this.#state.uri !== uri) {
      return this.getState();
    }

    this.#state = {
      ...this.#state,
      isStale: true,
      markdown,
    };
    this.notify();
    return this.getState();
  }

  public applyTransformResult(
    result: TransformResponse,
    options: ApplyTransformOptions = {},
  ): DocumentState {
    if (
      options.expectedUri !== undefined &&
      (this.#state.status !== "active" ||
        this.#state.uri !== options.expectedUri)
    ) {
      return this.getState();
    }

    const frontmatterTheme = result.frontmatter?.theme;
    const currentTheme =
      frontmatterTheme !== undefined && frontmatterTheme.length > 0
        ? frontmatterTheme
        : this.#state.currentTheme;
    const diagnostics = [
      ...(options.diagnostics ?? []),
      ...result.diagnostics.map((diagnostic) =>
        transformDiagnosticToMessage(diagnostic, options),
      ),
    ];

    this.#state = {
      ...this.#state,
      css: result.css,
      currentTheme,
      currentThemeFiles: options.themeFiles ?? [],
      diagnostics,
      diagramImages: options.diagramImages,
      frontmatter: result.frontmatter,
      generatedHtml: result.html,
      isStale: false,
      lastTransformedAt: options.transformedAt ?? Date.now(),
      resolvedCssMode: result.resolvedCssMode,
      resolvedLineBreakMode: result.resolvedLineBreakMode,
      resolvedThemeId: result.resolvedThemeId,
      transformFailed: result.failed === true,
    };
    this.notify();
    return this.getState();
  }

  public setInactive(): DocumentState {
    this.#state = createInactiveState(this.#state.currentTheme);
    this.notify();
    return this.getState();
  }

  public getCurrentTheme(): string {
    return this.#state.currentTheme;
  }

  public setCurrentTheme(themeId: string): void {
    this.#state = {
      ...this.#state,
      currentTheme: themeId,
      isStale: this.#state.status === "active",
    };
    this.notify();
  }

  public dispose(): void {
    this.#listeners.clear();
    this.#state = createInactiveState();
  }

  private notify(): void {
    for (const listener of this.#listeners) {
      listener(this.getState());
    }
  }
}

/**
 * Returns undefined for another document and for outdated results, and throws
 * when the transform failed.
 */
export function asCurrentDocument(
  state: DocumentState,
  uri: string,
): CurrentDocumentState | undefined {
  if (
    state.status !== "active" ||
    state.uri !== uri ||
    state.markdown === undefined ||
    state.isStale
  ) {
    return undefined;
  }
  if (state.transformFailed) {
    throw createTransformError(state.diagnostics);
  }
  return state as CurrentDocumentState;
}

export const THEME_UNKNOWN_MESSAGE =
  "The frontmatter of the document is invalid, so its theme is unknown.";

/** Whether invalid frontmatter hides the theme that the author asks for. */
export function isThemeUnknown({
  diagnostics,
  frontmatter,
}: Pick<DocumentState, "diagnostics" | "frontmatter">): boolean {
  return (
    frontmatter === undefined &&
    diagnostics.some(({ code }) => code === "invalid-frontmatter")
  );
}

/** The theme that the document asks for, even when it cannot be used. */
export function getRequestedThemeId({
  frontmatter,
}: Pick<DocumentState, "frontmatter">): string {
  return frontmatter?.theme || DEFAULT_THEME_ID;
}

export function createTransformError(
  diagnostics: readonly Pick<DiagnosticMessage, "code" | "message">[],
): Error {
  return new Error(
    diagnostics.map(formatDiagnostic).join(" ") || "The transform failed.",
  );
}

/** Why diagrams of a document that opts in to images have none. */
export function getMissingDiagramMessages(
  state: Pick<DocumentState, "diagnostics" | "diagramImages">,
): string[] {
  return state.diagramImages === undefined
    ? []
    : state.diagnostics
        .filter(({ code }) => code?.startsWith("mermaid-"))
        .map(formatDiagnostic);
}

export function createActiveDocumentSnapshot(
  document: TextDocumentSnapshotSource,
): ActiveDocumentSnapshot {
  return {
    languageId: document.languageId,
    markdown: document.getText(),
    uri: document.uri.toString(),
  };
}

function createInactiveState(currentTheme = DEFAULT_THEME_ID): DocumentState {
  return {
    currentTheme,
    currentThemeFiles: [],
    diagnostics: [],
    generatedHtml: "",
    isStale: false,
    status: "inactive",
    transformFailed: false,
  };
}

function cloneDocumentState(state: DocumentState): DocumentState {
  return {
    ...state,
    currentThemeFiles: state.currentThemeFiles.map(cloneThemeFileReference),
    diagnostics: state.diagnostics.map(cloneDiagnosticMessage),
    frontmatter:
      state.frontmatter === undefined ? undefined : { ...state.frontmatter },
  };
}

function cloneThemeFileReference(file: ThemeFileReference): ThemeFileReference {
  return { ...file };
}

function cloneDiagnosticMessage(
  diagnostic: DiagnosticMessage,
): DiagnosticMessage {
  return { ...diagnostic };
}

export function transformDiagnosticToMessage(
  diagnostic: TransformDiagnostic,
  {
    themeFiles,
    themeRootPath,
  }: Pick<ApplyTransformOptions, "themeFiles" | "themeRootPath">,
): DiagnosticMessage {
  const filePath =
    diagnostic.file === undefined || themeRootPath === undefined
      ? undefined
      : path.resolve(themeRootPath, diagnostic.file);
  const file = themeFiles?.find((themeFile) => themeFile.path === filePath);
  return {
    code: diagnostic.code,
    file: file?.path,
    message: diagnostic.message,
    // A position is only useful in the file that it belongs to.
    range: file === undefined ? undefined : diagnostic.range,
    severity: diagnostic.severity,
    source: diagnostic.source === "theme" ? "theme" : "transform",
  };
}
