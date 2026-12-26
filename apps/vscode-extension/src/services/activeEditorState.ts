import { GENERATED_HTML_SCHEME } from "../views/generatedHtmlView.js";
import {
  createActiveDocumentSnapshot,
  type DocumentStateService,
  type TextDocumentSnapshotSource,
} from "./documentStateService.js";
import {
  type CurrentThemeFilesState,
  isCurrentThemeFile,
  type ThemeFileDocumentSnapshot,
} from "./themeFileRefreshService.js";

export interface ActiveEditorSnapshotSource {
  document: TextDocumentSnapshotSource &
    ThemeFileDocumentSnapshot & { uri: { scheme?: string } };
}

/**
 * Whether focusing the file keeps the current Markdown document: a file of its
 * theme, because saving it updates Preview, or its generated HTML.
 */
export function belongsToCurrentDocument(
  state: CurrentThemeFilesState,
  uri: { fsPath?: string; scheme?: string },
): boolean {
  return (
    uri.scheme === GENERATED_HTML_SCHEME ||
    (uri.fsPath !== undefined && isCurrentThemeFile(state, uri.fsPath))
  );
}

export function updateActiveEditorState(
  documentStateService: DocumentStateService,
  editor: ActiveEditorSnapshotSource | undefined,
): void {
  if (editor === undefined) {
    return;
  }

  if (
    editor.document.languageId !== "markdown" &&
    belongsToCurrentDocument(
      documentStateService.getState(),
      editor.document.uri,
    )
  ) {
    return;
  }

  documentStateService.setActiveDocument(
    createActiveDocumentSnapshot(editor.document),
  );
}
