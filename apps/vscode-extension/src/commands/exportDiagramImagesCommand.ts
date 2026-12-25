import type { DiagramImageService } from "../diagrams/diagramImageService.js";
import type {
  DocumentState,
  DocumentStateService,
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
  refreshActiveDocument(): Promise<DocumentState>;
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
    let state = await options.refreshActiveDocument();
    if (documentUri === undefined || state.uri !== documentUri) {
      notifier.showErrorMessage("The current Markdown document has changed.");
      return false;
    }
    if (state.isStale) {
      notifier.showErrorMessage(
        "The Markdown document changed or could not be transformed. Try again.",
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

    const problems = state.diagnostics.filter(({ message }) =>
      message.startsWith("mermaid-"),
    );
    if (problems.length > 0) {
      notifier.showWarningMessage(
        `Some diagram images were not exported. ${problems.map(({ message }) => message).join(" ")}`,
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
 * another document becomes active.
 */
function waitForImages(
  documentStateService: DocumentStateService,
  documentUri: string,
  timeoutMs: number,
): Promise<DocumentState | undefined> {
  return new Promise((resolve) => {
    const finish = (state: DocumentState | undefined): void => {
      clearTimeout(timeout);
      subscription.dispose();
      resolve(state);
    };
    const timeout = setTimeout(() => finish(undefined), timeoutMs);
    const subscription = documentStateService.subscribe((state) => {
      if (state.uri !== documentUri) {
        finish(undefined);
      } else if (
        !state.isStale &&
        (state.diagramImages?.pending.length ?? 0) === 0
      ) {
        finish(state);
      }
    });
  });
}
