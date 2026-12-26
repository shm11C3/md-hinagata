import { belongsToCurrentDocument } from "../services/activeEditorState.js";
import type { CurrentThemeFilesState } from "../services/themeFileRefreshService.js";

export interface TextDocumentLike {
  getText(): string;
  languageId: string;
  uri: {
    fsPath?: string;
    scheme?: string;
    toString(): string;
  };
}

export interface ActiveTextEditorLike<
  TDocument extends TextDocumentLike = TextDocumentLike,
> {
  document: TDocument;
}

export interface ActiveWindowLike<
  TDocument extends TextDocumentLike = TextDocumentLike,
> {
  activeTextEditor: ActiveTextEditorLike<TDocument> | undefined;
  visibleTextEditors?: readonly ActiveTextEditorLike<TDocument>[];
  showInformationMessage(message: string): unknown;
}

export interface CurrentMarkdownState extends CurrentThemeFilesState {
  markdown?: string;
  uri?: string;
}

export interface CurrentMarkdownStateService {
  getState(): CurrentMarkdownState;
}

export interface MarkdownDocumentOpener<
  TDocument extends TextDocumentLike = TextDocumentLike,
> {
  openTextDocument(uri: string): Promise<TDocument>;
}

export const MARKDOWN_REQUIRED_MESSAGE =
  "Open a Markdown file to use md-hinagata commands.";

export function getActiveMarkdownDocument<
  TDocument extends TextDocumentLike = TextDocumentLike,
>(window: ActiveWindowLike<TDocument>): TDocument | undefined {
  const document = getOptionalActiveMarkdownDocument(window);
  if (document !== undefined) {
    return document;
  }

  window.showInformationMessage(MARKDOWN_REQUIRED_MESSAGE);
  return undefined;
}

export function getOptionalActiveMarkdownDocument<
  TDocument extends TextDocumentLike = TextDocumentLike,
>(
  window: Pick<ActiveWindowLike<TDocument>, "activeTextEditor">,
): TDocument | undefined {
  const document = window.activeTextEditor?.document;
  if (document?.languageId !== "markdown") {
    return undefined;
  }

  return document;
}

export function getVisibleMarkdownDocument<
  TDocument extends TextDocumentLike = TextDocumentLike,
>(
  window: Pick<ActiveWindowLike<TDocument>, "visibleTextEditors">,
): TDocument | undefined {
  const markdownDocumentsByUri = new Map<string, TDocument>();
  for (const editor of window.visibleTextEditors ?? []) {
    const document = editor.document;
    if (document.languageId !== "markdown") {
      continue;
    }

    markdownDocumentsByUri.set(document.uri.toString(), document);
  }

  if (markdownDocumentsByUri.size !== 1) {
    return undefined;
  }

  return [...markdownDocumentsByUri.values()][0];
}

/**
 * The visible Markdown document, unless a theme file or the generated HTML of
 * the current document is focused. Then Preview still shows the current document, so commands use it.
 */
function getUnfocusedMarkdownDocument<TDocument extends TextDocumentLike>(
  window: Pick<
    ActiveWindowLike<TDocument>,
    "activeTextEditor" | "visibleTextEditors"
  >,
  stateService: CurrentMarkdownStateService,
): TDocument | undefined {
  const focusedUri = window.activeTextEditor?.document.uri;
  const state = stateService.getState();
  return focusedUri !== undefined &&
    state.status === "active" &&
    belongsToCurrentDocument(state, focusedUri)
    ? undefined
    : getVisibleMarkdownDocument(window);
}

export function hasCurrentMarkdownDocument(
  window: Pick<ActiveWindowLike, "activeTextEditor" | "visibleTextEditors">,
  stateService: CurrentMarkdownStateService,
): boolean {
  return (
    getOptionalActiveMarkdownDocument(window) !== undefined ||
    getVisibleMarkdownDocument(window) !== undefined ||
    hasStoredMarkdownDocument(stateService)
  );
}

/** Unlike `prepareCurrentMarkdownDocument`, leaves the state unchanged. */
export function getCurrentMarkdownDocumentUri(
  window: Pick<ActiveWindowLike, "activeTextEditor" | "visibleTextEditors">,
  stateService: CurrentMarkdownStateService,
): string | undefined {
  const document =
    getOptionalActiveMarkdownDocument(window) ??
    getUnfocusedMarkdownDocument(window, stateService);
  if (document !== undefined) {
    return document.uri.toString();
  }

  const state = stateService.getState();
  return isStoredMarkdownState(state) ? state.uri : undefined;
}

export async function openCurrentMarkdownDocument<
  TDocument extends TextDocumentLike = TextDocumentLike,
>(
  window: Pick<
    ActiveWindowLike<TDocument>,
    "activeTextEditor" | "visibleTextEditors"
  >,
  stateService: CurrentMarkdownStateService,
  opener: MarkdownDocumentOpener<TDocument>,
): Promise<TDocument | undefined> {
  const activeDocument = getOptionalActiveMarkdownDocument(window);
  if (activeDocument !== undefined) {
    return activeDocument;
  }

  const visibleDocument = getUnfocusedMarkdownDocument(window, stateService);
  if (visibleDocument !== undefined) {
    return visibleDocument;
  }

  const state = stateService.getState();
  if (isStoredMarkdownState(state) && state.uri !== undefined) {
    let storedDocument: TDocument;
    try {
      storedDocument = await opener.openTextDocument(state.uri);
    } catch {
      return undefined;
    }

    if (storedDocument.languageId === "markdown") {
      return storedDocument;
    }
  }

  return undefined;
}

export function hasStoredMarkdownDocument(
  stateService: CurrentMarkdownStateService,
): boolean {
  return isStoredMarkdownState(stateService.getState());
}

export function prepareCurrentMarkdownDocument<
  TDocument extends TextDocumentLike = TextDocumentLike,
>(
  window: Pick<
    ActiveWindowLike<TDocument>,
    "activeTextEditor" | "visibleTextEditors"
  >,
  stateService: {
    getState(): CurrentMarkdownState;
    setActiveDocument(document: {
      languageId: string;
      markdown: string;
      uri: string;
    }): unknown;
  },
): boolean {
  const activeDocument = getOptionalActiveMarkdownDocument(window);
  if (activeDocument !== undefined) {
    stateService.setActiveDocument(createDocumentSnapshot(activeDocument));
    return true;
  }

  const visibleDocument = getUnfocusedMarkdownDocument(window, stateService);
  if (visibleDocument !== undefined) {
    stateService.setActiveDocument(createDocumentSnapshot(visibleDocument));
    return true;
  }

  if (hasStoredMarkdownDocument(stateService)) {
    return true;
  }

  return false;
}

function createDocumentSnapshot(document: TextDocumentLike): {
  languageId: string;
  markdown: string;
  uri: string;
} {
  return {
    languageId: document.languageId,
    markdown: document.getText(),
    uri: document.uri.toString(),
  };
}

function isStoredMarkdownState(state: CurrentMarkdownState): boolean {
  return (
    state.status === "active" &&
    state.uri !== undefined &&
    state.markdown !== undefined
  );
}
