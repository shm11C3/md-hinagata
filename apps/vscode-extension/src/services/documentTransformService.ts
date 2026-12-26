import type {
  DiagramImageResolution,
  DiagramImageService,
} from "../diagrams/diagramImageService.js";
import { getFileUriDirectory } from "../utils/uri.js";
import type { DiagnosticMessage } from "./diagnosticsService.js";
import {
  asCurrentDocument,
  type CurrentDocumentState,
  createTransformError,
  type DocumentStateService,
  getMissingDiagramMessages,
} from "./documentStateService.js";
import type { ThemeResolution } from "./themeResolver.js";
import type {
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

export interface FullDocumentResult {
  /** Why the page shows diagrams as source. Empty when all have an image. */
  diagramMessages: readonly string[];
  html: string;
}

export class DocumentTransformService {
  /** The request behind the current document state. */
  #appliedRequest: { request: TransformRequest; uri: string } | undefined;
  #latestRefresh: Promise<void> | undefined;
  #refreshSequence = 0;

  public constructor(
    private readonly documentStateService: DocumentStateService,
    private readonly themeResolver: DocumentTransformThemeResolver,
    private readonly transformService: DocumentTransformServiceLike,
    private readonly workspaceTrustService: WorkspaceTrustService,
    private readonly diagramImageService?: Pick<DiagramImageService, "resolve">,
  ) {}

  /** Updates the views. Commands that use the result call `refreshDocument`. */
  public refreshActiveDocument(): Promise<void> {
    this.#latestRefresh = this.refresh();
    return this.#latestRefresh;
  }

  /**
   * Refreshes a document and returns its results. Resolves to undefined when
   * the document is no longer current or was edited in the meantime, and
   * rejects when the transform failed.
   */
  public async refreshDocument(
    documentUri: string,
  ): Promise<CurrentDocumentState | undefined> {
    let refresh = this.refreshActiveDocument();
    await refresh;
    // A refresh that is overtaken applies nothing, so wait for the newer one.
    while (
      this.#latestRefresh !== undefined &&
      this.#latestRefresh !== refresh
    ) {
      refresh = this.#latestRefresh;
      await refresh;
    }
    return asCurrentDocument(this.documentStateService.getState(), documentUri);
  }

  private async refresh(): Promise<void> {
    const state = this.documentStateService.getState();
    if (
      state.status !== "active" ||
      state.uri === undefined ||
      state.markdown === undefined
    ) {
      return;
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
    let request = createRequest(source.markdown, usedThemeIds, resolutions);
    let result = await this.transformService.transform(request);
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
      request = createRequest(source.markdown, usedThemeIds, resolutions);
      result = await this.transformService.transform(request);
    }

    const isOutdated = () =>
      refreshSequence !== this.#refreshSequence ||
      !this.isCurrentSource(source);
    if (isOutdated()) {
      return;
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
        request = { ...request, diagramImages: diagramImages.images };
        result = await this.transformService.transform(request);
      }
      if (isOutdated()) {
        return;
      }
    }

    const diagnostics = collectResolutionDiagnostics(resolutions, {
      requestedThemeId: frontmatterThemeId,
      resolvedThemeId: result.resolvedThemeId,
    });
    const resolvedTheme = resolutions.get(result.resolvedThemeId)?.theme;
    this.#appliedRequest = { request, uri: source.uri };
    this.documentStateService.applyTransformResult(result, {
      diagnostics: [...diagnostics, ...(diagramImages?.diagnostics ?? [])],
      diagramImages,
      expectedUri: source.uri,
      themeFiles: resolvedTheme?.files ?? [],
      themeRootPath: resolvedTheme?.rootPath,
    });
  }

  /**
   * Transforms the current document into a complete page, with the same theme
   * and diagram images as Preview. Resolves to undefined when the document is
   * no longer current.
   */
  public async transformFullDocument(
    documentUri: string,
    fallbackTitle: string,
  ): Promise<FullDocumentResult | undefined> {
    const state = await this.refreshDocument(documentUri);
    const applied = this.#appliedRequest;
    if (
      state === undefined ||
      applied?.uri !== documentUri ||
      applied.request.markdown !== state.markdown
    ) {
      return undefined;
    }
    const { diagnostics, failed, html } = await this.transformService.transform(
      {
        ...applied.request,
        options: {
          ...applied.request.options,
          fullDocument: { fallbackTitle },
        },
      },
    );
    if (failed) {
      throw createTransformError(diagnostics);
    }
    return {
      diagramMessages: getMissingDiagramMessages(state),
      html,
    };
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

  private isCurrentSource(source: { markdown: string; uri: string }): boolean {
    const state = this.documentStateService.getState();
    return (
      state.status === "active" &&
      state.uri === source.uri &&
      state.markdown === source.markdown
    );
  }
}

function createRequest(
  markdown: string,
  themeIds: readonly string[],
  resolutions: ReadonlyMap<string, ThemeResolution>,
): TransformRequest {
  return {
    defaultThemeId: DEFAULT_THEME_ID,
    markdown,
    options: TRANSFORM_OPTIONS,
    themes: createThemePackages(themeIds, resolutions),
  };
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
      const diagnosticKey = `${diagnostic.source}:${diagnostic.file ?? ""}:${diagnostic.message}`;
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
