import {
  createActiveDocumentSnapshot,
  type DocumentStateService,
  type TextDocumentSnapshotSource,
} from "./documentStateService.js";
import {
  isCurrentThemeFile,
  type ThemeFileDocumentSnapshot,
} from "./themeFileRefreshService.js";

export interface ActiveEditorSnapshotSource {
  document: TextDocumentSnapshotSource & ThemeFileDocumentSnapshot;
}

export function updateActiveEditorState(
  documentStateService: DocumentStateService,
  editor: ActiveEditorSnapshotSource | undefined,
): void {
  if (editor === undefined) {
    return;
  }

  // Saving a theme file updates Preview, so editing one keeps the document.
  if (
    editor.document.languageId !== "markdown" &&
    isCurrentThemeFile(
      documentStateService.getState(),
      editor.document.uri.fsPath,
    )
  ) {
    return;
  }

  documentStateService.setActiveDocument(
    createActiveDocumentSnapshot(editor.document),
  );
}
