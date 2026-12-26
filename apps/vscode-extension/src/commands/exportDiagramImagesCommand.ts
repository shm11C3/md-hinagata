import type { DiagramImageService } from "../diagrams/diagramImageService.js";
import {
  asCurrentDocument,
  type CurrentDocumentState,
  type DocumentStateService,
  getMissingDiagramMessages,
} from "../services/documentStateService.js";
import { getErrorMessage } from "../utils/errors.js";

const DEFAULT_TIMEOUT_MS = 60_000;

export interface ExportDiagramImagesOptions {
  diagramImageService: Pick<
    DiagramImageService,
    "clearFailures" | "removeUnusedImages"
  >;
  documentStateService: DocumentStateService;
  isTrusted: boolean;
  notifier: {
    showErrorMessage(message: string): unknown;
    showInformationMessage(message: string): unknown;
    showWarningMessage(message: string): unknown;
  };
  openPreview(): void;
  refreshDocument(uri: string): Promise<CurrentDocumentState | undefined>;
  timeoutMs?: number;
}

/**
 * Creates every missing diagram image of the current document and removes
 * generated images that the document no longer uses.
 */
export async function exportDiagramImages(
  options: ExportDiagramImagesOptions,
): Promise<boolean> {
  const { documentStateService, notifier } = options;
  if (!options.isTrusted) {
    notifier.showErrorMessage(
      "Trust this workspace before exporting diagram images.",
    );
    return false;
  }

  try {
    options.diagramImageService.clearFailures();
    const documentUri = documentStateService.getState().uri;
    let state =
      documentUri === undefined
        ? undefined
        : await options.refreshDocument(documentUri);
    if (documentUri === undefined || state === undefined) {
      notifier.showErrorMessage(
        "The Markdown document has changed. Try again.",
      );
      return false;
    }

    if ((state.diagramImages?.pending.length ?? 0) > 0) {
      // Only the Preview webview can render diagrams.
      options.openPreview();
      const finishedState = await waitForImages(
        documentStateService,
        documentUri,
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      if (finishedState === undefined) {
        notifier.showErrorMessage(
          "Diagram images were not finished. Keep Preview and the document open, then try again.",
        );
        return false;
      }
      state = finishedState;
    }

    // Also covers an author who turns images off while the export is waiting.
    if (state.diagramImages === undefined) {
      notifier.showInformationMessage(
        "Set 'hinagata.diagrams: image' in the frontmatter to export diagram images.",
      );
      return false;
    }

    const problems = getMissingDiagramMessages(state);
    if (problems.length > 0) {
      notifier.showWarningMessage(
        `Some diagram images were not exported. ${problems.join(" ")}`,
      );
      return false;
    }

    const removedCount =
      await options.diagramImageService.removeUnusedImages(documentUri);
    notifier.showInformationMessage(
      `Diagram images are up to date.${removedCount === 0 ? "" : ` Removed ${removedCount} unused ${removedCount === 1 ? "image" : "images"}.`}`,
    );
    return true;
  } catch (error) {
    notifier.showErrorMessage(
      `Failed to export diagram images: ${getErrorMessage(error)}`,
    );
    return false;
  }
}

/**
 * Waits until no diagram is pending. Resolves to undefined on timeout or when
 * another document becomes active, and rejects when the transform fails.
 */
function waitForImages(
  documentStateService: DocumentStateService,
  documentUri: string,
  timeoutMs: number,
): Promise<CurrentDocumentState | undefined> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timeout);
      subscription.dispose();
    };
    const finish = (state: CurrentDocumentState | undefined): void => {
      stop();
      resolve(state);
    };
    const timeout = setTimeout(() => finish(undefined), timeoutMs);
    const subscription = documentStateService.subscribe((state) => {
      if (state.uri !== documentUri) {
        finish(undefined);
        return;
      }
      try {
        const current = asCurrentDocument(state, documentUri);
        if (
          current !== undefined &&
          (current.diagramImages?.pending.length ?? 0) === 0
        ) {
          finish(current);
        }
      } catch (error) {
        stop();
        reject(error);
      }
    });
  });
}
