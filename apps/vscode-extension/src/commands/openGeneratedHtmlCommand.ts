import type { CurrentDocumentState } from "../services/documentStateService.js";
import { getErrorMessage } from "../utils/errors.js";

export interface OpenGeneratedHtmlOptions {
  documentUri: string;
  notifier: {
    showErrorMessage(message: string): unknown;
  };
  refreshDocument(uri: string): Promise<CurrentDocumentState | undefined>;
  showGeneratedHtml(): PromiseLike<unknown>;
}

export async function openGeneratedHtml({
  documentUri,
  notifier,
  refreshDocument,
  showGeneratedHtml,
}: OpenGeneratedHtmlOptions): Promise<boolean> {
  try {
    if ((await refreshDocument(documentUri)) === undefined) {
      notifier.showErrorMessage(
        "The Markdown document has changed. Try again.",
      );
      return false;
    }

    await showGeneratedHtml();
    return true;
  } catch (error) {
    notifier.showErrorMessage(
      `Failed to open generated HTML: ${getErrorMessage(error)}`,
    );
    return false;
  }
}
