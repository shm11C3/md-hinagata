import type { CurrentDocumentState } from "../services/documentStateService.js";
import type {
  ThemeValidation,
  ThemeValidationService,
} from "../services/themeValidationService.js";
import { getErrorMessage } from "../utils/errors.js";

const SHOW_PROBLEMS_ACTION = "Show Problems";

export interface ValidateThemeOptions {
  documentUri: string;
  /** Changes when the document is edited or a file is saved. */
  getRevision(): string;
  isTrusted: boolean;
  notifier: {
    showErrorMessage(message: string): unknown;
    showInformationMessage(message: string): unknown;
    showWarningMessage(
      message: string,
      action: string,
    ): PromiseLike<string | undefined>;
  };
  openProblems(): unknown;
  refreshDocument(uri: string): Promise<CurrentDocumentState | undefined>;
  /** Returns false when another document has become current. */
  showThemeProblems(uri: string, validation: ThemeValidation): boolean;
  themeValidationService: Pick<ThemeValidationService, "validateTheme">;
}

/** Resolves to whether the theme was checked and has no problems. */
export async function validateTheme(
  options: ValidateThemeOptions,
): Promise<boolean> {
  const { documentUri, notifier } = options;
  try {
    let validation: ThemeValidation | undefined;
    let revision: string | undefined;
    // An edit or a saved file can outdate what was read for the check.
    while (revision !== options.getRevision()) {
      revision = options.getRevision();
      const state = await options.refreshDocument(documentUri);
      if (
        state !== undefined &&
        state.frontmatter === undefined &&
        state.diagnostics.some(({ code }) => code === "invalid-frontmatter")
      ) {
        notifier.showErrorMessage(
          "The frontmatter of the document is invalid, so its theme is unknown.",
        );
        return false;
      }
      validation =
        state === undefined
          ? undefined
          : await options.themeValidationService.validateTheme(state);
    }
    if (
      validation === undefined ||
      !options.showThemeProblems(documentUri, validation)
    ) {
      notifier.showErrorMessage(
        "The Markdown document has changed. Try again.",
      );
      return false;
    }

    const { diagnostics, source, themeId } = validation;
    if (source === undefined) {
      notifier.showErrorMessage(
        options.isTrusted
          ? `Theme '${themeId}' was not found.`
          : `Theme '${themeId}' was not found. Themes in the workspace are ignored until you trust it.`,
      );
      return false;
    }

    const theme = `${source === "bundled" ? "Bundled theme" : "Theme"} '${themeId}'`;
    if (diagnostics.length === 0) {
      notifier.showInformationMessage(`${theme} has no problems.`);
      return true;
    }

    const count =
      diagnostics.length === 1 ? "1 problem" : `${diagnostics.length} problems`;
    // The command is done. It does not wait for the notification to close.
    void notifier
      .showWarningMessage(`${theme} has ${count}.`, SHOW_PROBLEMS_ACTION)
      .then((action) => {
        if (action === SHOW_PROBLEMS_ACTION) {
          options.openProblems();
        }
      });
    return false;
  } catch (error) {
    notifier.showErrorMessage(
      `Failed to validate the theme: ${getErrorMessage(error)}`,
    );
    return false;
  }
}
