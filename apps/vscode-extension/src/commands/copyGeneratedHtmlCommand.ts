import type {
  CurrentDocumentState,
  DocumentState,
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
  /** Without the HTML, which only `refreshDocument` provides checked. */
  documentStateService: {
    getState(): Pick<DocumentState, "status" | "uri">;
  };
  notifier: CopyGeneratedHtmlNotifier;
  refreshDocument(uri: string): Promise<CurrentDocumentState | undefined>;
}

export async function copyGeneratedHtml(
  options: CopyGeneratedHtmlOptions,
): Promise<boolean> {
  try {
    const { status, uri } = options.documentStateService.getState();
    if (status !== "active" || uri === undefined) {
      options.notifier.showErrorMessage(
        "Open a Markdown file before copying generated HTML.",
      );
      return false;
    }

    const state = await options.refreshDocument(uri);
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
