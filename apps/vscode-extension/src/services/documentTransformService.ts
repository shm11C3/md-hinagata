import type {
  DiagramImageResolution,
  DiagramImageService,
} from "../diagrams/diagramImageService.js";
import { getFileUriDirectory } from "../utils/uri.js";
import type { DiagnosticMessage } from "./diagnosticsService.js";
import type {
  DocumentState,
  DocumentStateService,
} from "./documentStateService.js";
import type { ThemeResolution } from "./themeResolver.js";
import type {
  DiagramImage,
  ThemePackage,
  TransformRequest,
  TransformResponse,
} from "./transformService.js";
import type { WorkspaceTrustService } from "./workspaceTrustService.js";

const DEFAULT_THEME_ID = "default";
const TRANSFORM_OPTIONS = {
  allowRawHtml: false,
} as const;

export interface DocumentTransformThemeResolver {
  resolveTheme(
    themeId: string,
    options: { isWorkspaceTrusted: boolean; documentDirectory?: string },
  ): Promise<ThemeResolution>;
}

export interface DocumentTransformServiceLike {
  transform(request: TransformRequest): Promise<TransformResponse>;
}

export class DocumentTransformService {
  #refreshSequence = 0;

  public constructor(
    private readonly documentStateService: DocumentStateService,
    private readonly themeResolver: DocumentTransformThemeResolver,
    private readonly transformService: DocumentTransformServiceLike,
    private readonly workspaceTrustService: WorkspaceTrustService,
    private readonly diagramImageService?: Pick<DiagramImageService, "resolve">,
  ) {}

  public async refreshActiveDocument(): Promise<DocumentState> {
    const state = this.documentStateService.getState();
    if (
      state.status !== "active" ||
      state.uri === undefined ||
      state.markdown === undefined
    ) {
      return state;
    }

    const source = {
      markdown: state.markdown,
      uri: state.uri,
    };
    const refreshSequence = ++this.#refreshSequence;
    // Theme discovery walks up from the document's directory, so a document in
    // a nested folder resolves its own workspace themes even when the opened
    // workspace root is an ancestor (#160).
    const documentDirectory = getFileUriDirectory(source.uri);
    // A document without `hinagata.theme` must always resolve to the bundled
    // default theme. Deriving this from `state.currentTheme` would leak the
    // previously active document's theme into theme-less documents (#111).
    const candidateThemeIds = [DEFAULT_THEME_ID];
    const resolutions = new Map<string, ThemeResolution>();
    await this.resolveThemeCandidates(
      candidateThemeIds,
      resolutions,
      documentDirectory,
    );

    let usedThemeIds = candidateThemeIds;
    let result = await this.transformWithThemeCandidates(
      source.markdown,
      usedThemeIds,
      resolutions,
    );
    const frontmatterThemeId = readThemeId(result.frontmatter?.theme);

    if (
      frontmatterThemeId !== undefined &&
      !candidateThemeIds.includes(frontmatterThemeId)
    ) {
      usedThemeIds = uniqueThemeIds([frontmatterThemeId, ...candidateThemeIds]);
      await this.resolveThemeCandidates(
        [frontmatterThemeId],
        resolutions,
        documentDirectory,
      );
      result = await this.transformWithThemeCandidates(
        source.markdown,
        usedThemeIds,
        resolutions,
      );
    }

    const isOutdated = () =>
      refreshSequence !== this.#refreshSequence ||
      !this.isCurrentSource(source);
    if (isOutdated()) {
      return this.documentStateService.getState();
    }

    let diagramImages: DiagramImageResolution | undefined;
    if (
      result.resolvedDiagramMode === "image" &&
      this.diagramImageService !== undefined
    ) {
      diagramImages = await this.diagramImageService.resolve(
        source.uri,
        result.diagrams ?? [],
      );
      if (diagramImages.images.length > 0) {
        result = await this.transformWithThemeCandidates(
          source.markdown,
          usedThemeIds,
          resolutions,
          diagramImages.images,
        );
      }
      if (isOutdated()) {
        return this.documentStateService.getState();
      }
    }

    const diagnostics = collectResolutionDiagnostics(resolutions, {
      requestedThemeId: frontmatterThemeId,
      resolvedThemeId: result.resolvedThemeId,
    });
    const resolvedTheme = resolutions.get(result.resolvedThemeId)?.theme;
    return this.documentStateService.applyTransformResult(result, {
      diagnostics: [...diagnostics, ...(diagramImages?.diagnostics ?? [])],
      diagramImages,
      expectedUri: source.uri,
      themeFiles: resolvedTheme?.files ?? [],
    });
  }

  private async resolveThemeCandidates(
    themeIds: readonly string[],
    resolutions: Map<string, ThemeResolution>,
    documentDirectory: string | undefined,
  ): Promise<void> {
    for (const themeId of themeIds) {
      if (resolutions.has(themeId)) {
        continue;
      }

      resolutions.set(
        themeId,
        await this.themeResolver.resolveTheme(themeId, {
          isWorkspaceTrusted: this.workspaceTrustService.isTrusted,
          documentDirectory,
        }),
      );
    }
  }

  private async transformWithThemeCandidates(
    markdown: string,
    themeIds: readonly string[],
    resolutions: ReadonlyMap<string, ThemeResolution>,
    diagramImages?: readonly DiagramImage[],
  ): Promise<TransformResponse> {
    return this.transformService.transform({
      defaultThemeId: DEFAULT_THEME_ID,
      ...(diagramImages === undefined ? {} : { diagramImages }),
      markdown,
      options: TRANSFORM_OPTIONS,
      themes: createThemePackages(themeIds, resolutions),
    });
  }

  private isCurrentSource(source: { markdown: string; uri: string }): boolean {
    const state = this.documentStateService.getState();
    return (
      state.status === "active" &&
      state.uri === source.uri &&
      state.markdown === source.markdown
    );
  }
}

function createThemePackages(
  themeIds: readonly string[],
  resolutions: ReadonlyMap<string, ThemeResolution>,
): ThemePackage[] {
  const themes: ThemePackage[] = [];
  const seenThemeIds = new Set<string>();
  for (const themeId of themeIds) {
    const themePackage = resolutions.get(themeId)?.theme?.themePackage;
    if (themePackage === undefined || seenThemeIds.has(themePackage.id)) {
      continue;
    }

    themes.push(themePackage);
    seenThemeIds.add(themePackage.id);
  }

  return themes;
}

function collectResolutionDiagnostics(
  resolutions: ReadonlyMap<string, ThemeResolution>,
  options: {
    requestedThemeId?: string;
    resolvedThemeId: string;
  },
): DiagnosticMessage[] {
  const diagnosticThemeIds =
    options.requestedThemeId === undefined
      ? [DEFAULT_THEME_ID, options.resolvedThemeId]
      : [options.requestedThemeId, options.resolvedThemeId, DEFAULT_THEME_ID];
  const diagnostics: DiagnosticMessage[] = [];
  const seenDiagnostics = new Set<string>();

  for (const themeId of uniqueThemeIds(diagnosticThemeIds)) {
    for (const diagnostic of resolutions.get(themeId)?.diagnostics ?? []) {
      const diagnosticKey = `${diagnostic.source}:${diagnostic.message}`;
      if (seenDiagnostics.has(diagnosticKey)) {
        continue;
      }

      diagnostics.push(diagnostic);
      seenDiagnostics.add(diagnosticKey);
    }
  }

  return diagnostics;
}

function uniqueThemeIds(themeIds: readonly string[]): string[] {
  const seenThemeIds = new Set<string>();
  const uniqueIds: string[] = [];
  for (const themeId of themeIds) {
    if (themeId.length === 0 || seenThemeIds.has(themeId)) {
      continue;
    }

    uniqueIds.push(themeId);
    seenThemeIds.add(themeId);
  }

  return uniqueIds;
}

function readThemeId(themeId: string | undefined): string | undefined {
  if (themeId === undefined || themeId.length === 0) {
    return undefined;
  }

  return themeId;
}
