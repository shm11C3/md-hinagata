import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  DocumentTransformService,
  FullDocumentResult,
} from "../services/documentTransformService.js";
import { getErrorMessage, isMissingFileError } from "../utils/errors.js";
import { getFileUriDirectory } from "../utils/uri.js";

/** A `src` or `href` that depends on the location of the page. */
const RELATIVE_REFERENCE_PATTERN =
  /<[a-z][^<>]*\s(?:src|href)\s*=\s*["']?(?![a-z][a-z0-9+.-]*:|[/#"'\s>])/i;

export interface ExportFullHtmlOptions {
  documentTransformService: Pick<
    DocumentTransformService,
    "transformFullDocument"
  >;
  documentUri: string;
  isTrusted: boolean;
  notifier: {
    showErrorMessage(message: string): unknown;
    showInformationMessage(message: string): unknown;
    showWarningMessage(message: string): unknown;
  };
  /** Asks where to save and resolves to a URI, or undefined on cancel. */
  pickTarget(defaultPath: string | undefined): PromiseLike<string | undefined>;
  writeFile(targetUri: string, content: string): PromiseLike<void>;
}

/** Saves the current document as a complete HTML page. */
export async function exportFullHtml(
  options: ExportFullHtmlOptions,
): Promise<boolean> {
  const { documentUri, notifier } = options;
  if (!options.isTrusted) {
    notifier.showErrorMessage("Trust this workspace before exporting HTML.");
    return false;
  }

  try {
    const documentPath = getDocumentPath(documentUri);
    const targetUri = await options.pickTarget(
      documentPath.dir === ""
        ? undefined
        : path.join(documentPath.dir, `${documentPath.name}.html`),
    );
    if (targetUri === undefined) {
      return false;
    }
    if (await isSameFile(targetUri, documentUri)) {
      notifier.showErrorMessage(
        "Choose another file. The Markdown document would be overwritten.",
      );
      return false;
    }

    // Transforms after the dialog, so the page has the latest text.
    const result = await options.documentTransformService.transformFullDocument(
      documentUri,
      documentPath.name,
    );
    if (result === undefined) {
      notifier.showErrorMessage(
        "The Markdown document changed or could not be transformed. Try again.",
      );
      return false;
    }

    await options.writeFile(targetUri, result.html);

    const message = "Full HTML exported.";
    const warnings = getWarnings(result, documentUri, targetUri);
    if (warnings.length > 0) {
      notifier.showWarningMessage([message, ...warnings].join(" "));
    } else {
      notifier.showInformationMessage(message);
    }
    return true;
  } catch (error) {
    notifier.showErrorMessage(
      `Failed to export full HTML: ${getErrorMessage(error)}`,
    );
    return false;
  }
}

/** Also recognizes links and names that differ only in letter case. */
async function isSameFile(uri: string, otherUri: string): Promise<boolean> {
  if (uri === otherUri) {
    return true;
  }
  if (
    getFileUriDirectory(uri) === undefined ||
    getFileUriDirectory(otherUri) === undefined
  ) {
    return false;
  }

  try {
    const [file, otherFile] = await Promise.all(
      [uri, otherUri].map((value) =>
        stat(fileURLToPath(value), { bigint: true }),
      ),
    );
    return file?.dev === otherFile?.dev && file?.ino === otherFile?.ino;
  } catch (error) {
    if (isMissingFileError(error)) {
      return false;
    }
    throw error;
  }
}

function getWarnings(
  { diagramMessages, html }: FullDocumentResult,
  documentUri: string,
  targetUri: string,
): string[] {
  const warnings: string[] = [];
  if (diagramMessages.length > 0) {
    warnings.push("Some diagrams are shown as source.", ...diagramMessages);
  }
  if (
    getDirectory(documentUri) !== getDirectory(targetUri) &&
    RELATIVE_REFERENCE_PATTERN.test(html)
  ) {
    warnings.push(
      "The page has relative links or images, which may not work from the new location.",
    );
  }
  return warnings;
}

/** A path for files, otherwise the URI up to the last slash. */
function getDirectory(uri: string): string {
  return getFileUriDirectory(uri) ?? uri.slice(0, uri.lastIndexOf("/") + 1);
}

/** `dir` is empty for documents that are not files, such as untitled ones. */
function getDocumentPath(documentUri: string): { dir: string; name: string } {
  const isFile = getFileUriDirectory(documentUri) !== undefined;
  const { dir, name } = path.parse(
    isFile
      ? fileURLToPath(documentUri)
      : decodeURIComponent(documentUri.replace(/^[^:]*:/, "")),
  );
  return { dir: isFile ? dir : "", name };
}
