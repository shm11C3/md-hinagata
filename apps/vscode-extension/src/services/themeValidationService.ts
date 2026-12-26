import { getFileUriDirectory } from "../utils/uri.js";
import type { DiagnosticMessage } from "./diagnosticsService.js";
import {
  type CurrentDocumentState,
  getRequestedThemeId,
  transformDiagnosticToMessage,
} from "./documentStateService.js";
import type { ThemeResolver } from "./themeResolver.js";
import type { ThemeSource, TransformService } from "./transformService.js";
import type { WorkspaceTrustService } from "./workspaceTrustService.js";

export interface ThemeValidation {
  diagnostics: readonly DiagnosticMessage[];
  manifestPath: string | undefined;
  /** Undefined when no directory has a `theme.json` for the theme. */
  source: ThemeSource | undefined;
  themeId: string;
}

/** Checks the whole theme that a document asks for, as saved on disk. */
export class ThemeValidationService {
  public constructor(
    private readonly themeResolver: Pick<ThemeResolver, "readTheme">,
    private readonly transformService: Pick<TransformService, "validateTheme">,
    private readonly workspaceTrustService: WorkspaceTrustService,
  ) {}

  public async validateTheme({
    frontmatter,
    uri,
  }: Pick<
    CurrentDocumentState,
    "frontmatter" | "uri"
  >): Promise<ThemeValidation> {
    const themeId = getRequestedThemeId({ frontmatter });
    const theme = await this.themeResolver.readTheme(themeId, {
      documentDirectory: getFileUriDirectory(uri),
      isWorkspaceTrusted: this.workspaceTrustService.isTrusted,
    });
    if (theme === undefined) {
      return {
        diagnostics: [],
        manifestPath: undefined,
        source: undefined,
        themeId,
      };
    }

    const { contents, diagnostics, manifestPath, source } = theme;
    const templateDiagnostics =
      contents === undefined
        ? []
        : await this.transformService.validateTheme(contents.themePackage);
    return {
      diagnostics: uniqueDiagnostics([
        ...diagnostics,
        ...templateDiagnostics.map((diagnostic) => {
          const message = transformDiagnosticToMessage(diagnostic, {
            themeFiles: contents?.files,
            themeRootPath: contents?.rootPath,
          });
          return { ...message, file: message.file ?? manifestPath };
        }),
      ]),
      manifestPath,
      source,
      themeId,
    };
  }
}

/** Several template keys can use the same missing file. */
function uniqueDiagnostics(
  diagnostics: readonly DiagnosticMessage[],
): DiagnosticMessage[] {
  const byContent = new Map(
    diagnostics.map((diagnostic) => [JSON.stringify(diagnostic), diagnostic]),
  );
  return [...byContent.values()];
}
