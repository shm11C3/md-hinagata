import {
  asCurrentDocument,
  type CurrentDocumentState,
  type DocumentStateService,
} from "../services/documentStateService.js";
import { getErrorMessage } from "../utils/errors.js";

export interface ClipboardLike {
  writeText(value: string): void | PromiseLike<void>;
}

export interface CopyGeneratedHtmlNotifier {
  showErrorMessage(message: string): unknown;
  showInformationMessage(message: string): unknown;
}

export interface CopyGeneratedHtmlOptions {
  clipboard: ClipboardLike;
  documentStateService: Pick<DocumentStateService, "getState">;
  notifier: CopyGeneratedHtmlNotifier;
  refreshDocument(uri: string): Promise<CurrentDocumentState | undefined>;
}

export async function copyGeneratedHtml(
  options: CopyGeneratedHtmlOptions,
): Promise<boolean> {
  try {
    const previousState = options.documentStateService.getState();
    const { status, uri } = previousState;
    if (status !== "active" || uri === undefined) {
      options.notifier.showErrorMessage(
        "Open a Markdown file before copying generated HTML.",
      );
      return false;
    }

    // A failed transform leaves no HTML, so it is tried again.
    const current = asCurrentDocument(previousState, uri);
    const state = current?.generatedHtml
      ? current
      : await options.refreshDocument(uri);
    if (state === undefined) {
      options.notifier.showErrorMessage(
        "The Markdown document has changed. Try again.",
      );
      return false;
    }

    await options.clipboard.writeText(state.generatedHtml);
    options.notifier.showInformationMessage("Generated HTML copied.");
    return true;
  } catch (error) {
    options.notifier.showErrorMessage(
      `Failed to copy generated HTML: ${getErrorMessage(error)}`,
    );
    return false;
  }
}
