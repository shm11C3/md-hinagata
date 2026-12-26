import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import {
  getErrorMessage,
  isMissingFileError,
  isRecord,
} from "../utils/errors.js";
import type { DiagnosticMessage } from "./diagnosticsService.js";
import type {
  ThemeManifest,
  ThemePackage,
  ThemeSource,
} from "./transformService.js";

export const WORKSPACE_THEME_DIRECTORY = ".md-hinagata/themes";

export interface ThemeResolverUri {
  fsPath: string;
}

export interface ThemeResolverWorkspaceFolder {
  uri: ThemeResolverUri;
}

export interface ThemeSelectionOptions {
  isWorkspaceTrusted: boolean;
  /**
   * Absolute path of the directory that contains the active Markdown document.
   * When provided (and the workspace is trusted), theme discovery also walks up
   * from this directory looking for `.md-hinagata/themes`, so a document in a
   * nested folder resolves its own workspace themes even when the opened
   * workspace root is an ancestor.
   */
  documentDirectory?: string;
}

export interface ThemeResolutionOptions extends ThemeSelectionOptions {
  workspaceFolders?: readonly ThemeResolverWorkspaceFolder[];
}

export interface ThemeResolverOptions {
  bundledThemeRoots?: readonly string[];
  readTextFile?: (filePath: string) => Promise<string>;
  workspaceFolders?:
    | readonly ThemeResolverWorkspaceFolder[]
    | (() => readonly ThemeResolverWorkspaceFolder[] | undefined)
    | undefined;
}

export interface ThemeFileReference {
  kind: "manifest" | "stylesheet" | "template";
  label: string;
  path: string;
  templateKey?: string;
}

export interface SelectableTheme {
  id: string;
  source: ThemeSource;
}

export interface ResolvedTheme {
  files: readonly ThemeFileReference[];
  rootPath: string;
  source: ThemeSource;
  themePackage: ThemePackage;
}

export interface ThemeResolution {
  diagnostics: readonly DiagnosticMessage[];
  theme?: ResolvedTheme;
}

interface ThemeLoadResult extends ThemeResolution {
  /** Everything that could be read, even when the theme is not usable. */
  contents?: ResolvedTheme;
  manifestFound: boolean;
}

/** A theme as it is on disk, with all of its problems. */
export interface ThemeOnDisk {
  /** Undefined when `theme.json` is not a JSON object. */
  contents: ResolvedTheme | undefined;
  diagnostics: readonly DiagnosticMessage[];
  manifestPath: string;
  source: ThemeSource;
}

/** Values of `theme.json`. Invalid ones are undefined, and invalid paths "". */
type ThemeManifestValues = Partial<ThemeManifest> &
  Pick<ThemeManifest, "templates">;

interface ThemeFileReadResult {
  missing: boolean;
  text?: string;
}

export class ThemeResolver {
  readonly #bundledThemeRoots: readonly string[];
  readonly #readTextFile: (filePath: string) => Promise<string>;
  readonly #workspaceFolders:
    | readonly ThemeResolverWorkspaceFolder[]
    | (() => readonly ThemeResolverWorkspaceFolder[] | undefined)
    | undefined;

  public constructor(
    extensionUri: ThemeResolverUri,
    options: ThemeResolverOptions = {},
  ) {
    this.#bundledThemeRoots =
      options.bundledThemeRoots ?? getDefaultBundledThemeRoots(extensionUri);
    this.#readTextFile = options.readTextFile ?? readTextUtf8;
    this.#workspaceFolders = options.workspaceFolders;
  }

  public getBundledThemeRoots(): readonly string[] {
    return [...this.#bundledThemeRoots];
  }

  public canSelectTheme(
    themeId: string,
    options: ThemeSelectionOptions,
  ): boolean {
    void options;
    return isValidThemeId(themeId);
  }

  public async listSelectableThemes(
    options: ThemeResolutionOptions,
  ): Promise<SelectableTheme[]> {
    const themes: SelectableTheme[] = [];
    const seenThemeIds = new Set<string>();

    for (const workspaceThemeRoot of this.getWorkspaceThemeRoots(options)) {
      await this.collectThemeDirectories(
        workspaceThemeRoot,
        "workspace",
        themes,
        seenThemeIds,
        options,
      );
    }

    for (const bundledThemeRoot of this.#bundledThemeRoots) {
      await this.collectThemeDirectories(
        bundledThemeRoot,
        "bundled",
        themes,
        seenThemeIds,
        options,
      );
    }

    return themes;
  }

  public async resolveTheme(
    themeId: string,
    options: ThemeResolutionOptions,
  ): Promise<ThemeResolution> {
    const diagnostics: DiagnosticMessage[] = [];
    if (!isValidThemeId(themeId)) {
      return {
        diagnostics: [themeDiagnostic(`Invalid theme id '${themeId}'.`)],
      };
    }

    for (const workspaceThemeRoot of this.getWorkspaceThemeRoots(options)) {
      const workspaceTheme = await this.loadThemeFromRoot(
        path.join(workspaceThemeRoot, themeId),
        "workspace",
        themeId,
      );
      diagnostics.push(...workspaceTheme.diagnostics);
      if (workspaceTheme.theme !== undefined) {
        return {
          diagnostics,
          theme: workspaceTheme.theme,
        };
      }
    }

    let bundledManifestFound = false;
    for (const bundledThemeRoot of this.#bundledThemeRoots) {
      const bundledTheme = await this.loadThemeFromRoot(
        path.join(bundledThemeRoot, themeId),
        "bundled",
        themeId,
      );
      diagnostics.push(...bundledTheme.diagnostics);
      bundledManifestFound ||= bundledTheme.manifestFound;
      if (bundledTheme.theme !== undefined) {
        return {
          diagnostics,
          theme: bundledTheme.theme,
        };
      }
    }

    if (!bundledManifestFound) {
      diagnostics.push(
        themeDiagnostic(`Bundled theme '${themeId}' is missing theme.json.`),
      );
    }

    return { diagnostics };
  }

  /**
   * Reads the theme with this id that `resolveTheme` looks at first, without
   * falling back to another one when it has problems.
   */
  public async readTheme(
    themeId: string,
    options: ThemeResolutionOptions,
  ): Promise<ThemeOnDisk | undefined> {
    if (!isValidThemeId(themeId)) {
      return undefined;
    }

    const candidates = [
      ...this.getWorkspaceThemeRoots(options).map((root) => ({
        root,
        source: "workspace" as const,
      })),
      ...this.#bundledThemeRoots.map((root) => ({
        root,
        source: "bundled" as const,
      })),
    ];
    for (const { root, source } of candidates) {
      const themeRoot = path.join(root, themeId);
      const { contents, diagnostics, manifestFound } =
        await this.loadThemeFromRoot(themeRoot, source, themeId);
      if (manifestFound) {
        const manifestPath = path.join(themeRoot, "theme.json");
        return { contents, diagnostics, manifestPath, source };
      }
    }
    return undefined;
  }

  public dispose(): void {}

  private getWorkspaceFolders(
    options: ThemeResolutionOptions,
  ): readonly ThemeResolverWorkspaceFolder[] {
    if (options.workspaceFolders !== undefined) {
      return options.workspaceFolders;
    }

    if (typeof this.#workspaceFolders === "function") {
      return this.#workspaceFolders() ?? [];
    }

    return this.#workspaceFolders ?? [];
  }

  private getWorkspaceThemeRoots(options: ThemeResolutionOptions): string[] {
    if (!options.isWorkspaceTrusted) {
      return [];
    }

    const workspaceFolders = this.getWorkspaceFolders(options);
    const themeRoots: string[] = [];

    const documentDirectory = normalizeDirectory(options.documentDirectory);
    if (documentDirectory !== undefined) {
      const boundary = findContainingFolder(
        workspaceFolders,
        documentDirectory,
      );
      for (const directory of ancestorDirectories(
        documentDirectory,
        boundary,
      )) {
        themeRoots.push(path.join(directory, WORKSPACE_THEME_DIRECTORY));
      }
    }

    for (const workspaceFolder of workspaceFolders) {
      themeRoots.push(
        path.join(workspaceFolder.uri.fsPath, WORKSPACE_THEME_DIRECTORY),
      );
    }

    return uniquePaths(themeRoots);
  }

  private async collectThemeDirectories(
    themeRoot: string,
    source: ThemeSource,
    themes: SelectableTheme[],
    seenThemeIds: Set<string>,
    options: ThemeSelectionOptions,
  ): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(themeRoot, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries.sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      if (
        !entry.isDirectory() ||
        seenThemeIds.has(entry.name) ||
        !this.canSelectTheme(entry.name, options)
      ) {
        continue;
      }

      if (
        !(await this.isSelectableThemeDirectory(themeRoot, source, entry.name))
      ) {
        continue;
      }

      themes.push({
        id: entry.name,
        source,
      });
      seenThemeIds.add(entry.name);
    }
  }

  private async isSelectableThemeDirectory(
    themeRoot: string,
    source: ThemeSource,
    themeId: string,
  ): Promise<boolean> {
    const result = await this.loadThemeFromRoot(
      path.join(themeRoot, themeId),
      source,
      themeId,
    );
    return result.theme !== undefined;
  }

  /** Loads a theme. Its problems have to be fixed in or next to `theme.json`. */
  private async loadThemeFromRoot(
    themeRoot: string,
    source: ThemeSource,
    requestedThemeId: string,
  ): Promise<ThemeLoadResult> {
    const result = await this.loadTheme(themeRoot, source, requestedThemeId);
    const file = path.join(themeRoot, "theme.json");
    return {
      ...result,
      diagnostics: result.diagnostics.map((diagnostic) => ({
        ...diagnostic,
        file,
      })),
    };
  }

  private async loadTheme(
    themeRoot: string,
    source: ThemeSource,
    requestedThemeId: string,
  ): Promise<ThemeLoadResult> {
    const diagnostics: DiagnosticMessage[] = [];
    const manifestPath = path.join(themeRoot, "theme.json");
    const manifestRead = await this.readThemeFile(
      manifestPath,
      diagnostics,
      undefined,
    );

    if (manifestRead.text === undefined) {
      return {
        diagnostics,
        manifestFound: !manifestRead.missing,
      };
    }

    const parsedManifest = parseThemeManifest(
      manifestRead.text,
      manifestPath,
      diagnostics,
    );
    if (parsedManifest === undefined) {
      return {
        diagnostics,
        manifestFound: true,
      };
    }
    const { isValid: isValidManifest, manifest } = parsedManifest;

    if (manifest.id !== undefined && manifest.id !== requestedThemeId) {
      diagnostics.push(
        themeDiagnostic(
          `${capitalize(source)} theme '${requestedThemeId}' has manifest id '${manifest.id}'.`,
        ),
      );
    }

    const files: ThemeFileReference[] = [
      {
        kind: "manifest",
        label: "theme.json",
        path: manifestPath,
      },
    ];
    const themeLabel = `${capitalize(source)} theme '${requestedThemeId}'`;
    const css =
      manifest.entryCss === undefined
        ? undefined
        : await this.readThemeAsset(
            themeRoot,
            manifest.entryCss,
            diagnostics,
            `${themeLabel} is missing stylesheet '${manifest.entryCss}'.`,
          );
    if (css !== undefined && manifest.entryCss !== undefined) {
      files.push({
        kind: "stylesheet",
        label: path.basename(manifest.entryCss),
        path:
          resolveThemeAssetPath(themeRoot, manifest.entryCss, diagnostics) ??
          "",
      });
    }

    const templates: Record<string, string> = {};
    for (const [templateKey, templatePath] of Object.entries(
      manifest.templates,
    )) {
      if (templatePath === "") {
        continue;
      }
      const template = await this.readThemeAsset(
        themeRoot,
        templatePath,
        diagnostics,
        `${themeLabel} is missing template '${templatePath}'.`,
      );

      if (template === undefined) {
        continue;
      }

      const resolvedPath = resolveThemeAssetPath(
        themeRoot,
        templatePath,
        diagnostics,
      );
      if (resolvedPath === undefined) {
        continue;
      }

      templates[templateKey] = template;
      files.push({
        kind: "template",
        label: path.basename(templatePath),
        path: resolvedPath,
        templateKey,
      });
    }

    const completeManifest: ThemeManifest = {
      ...manifest,
      entryCss: manifest.entryCss ?? "",
      id: manifest.id ?? requestedThemeId,
      name: manifest.name ?? "",
      version: manifest.version ?? "",
    };
    const contents: ResolvedTheme = {
      files: files.filter((file) => file.path.length > 0),
      rootPath: themeRoot,
      source,
      themePackage: {
        css,
        id: completeManifest.id,
        manifest: completeManifest,
        name: completeManifest.name,
        source,
        templates,
        version: completeManifest.version,
      },
    };
    return {
      contents,
      diagnostics,
      manifestFound: true,
      theme:
        isValidManifest && manifest.id === requestedThemeId
          ? contents
          : undefined,
    };
  }

  private async readThemeAsset(
    themeRoot: string,
    relativePath: string,
    diagnostics: DiagnosticMessage[],
    missingMessage: string,
  ): Promise<string | undefined> {
    const filePath = resolveThemeAssetPath(
      themeRoot,
      relativePath,
      diagnostics,
    );
    if (filePath === undefined) {
      return undefined;
    }

    return (await this.readThemeFile(filePath, diagnostics, missingMessage))
      .text;
  }

  private async readThemeFile(
    filePath: string,
    diagnostics: DiagnosticMessage[],
    missingMessage: string | undefined,
  ): Promise<ThemeFileReadResult> {
    try {
      return {
        missing: false,
        text: await this.#readTextFile(filePath),
      };
    } catch (error) {
      if (isMissingFileError(error)) {
        if (missingMessage !== undefined) {
          diagnostics.push(themeDiagnostic(missingMessage));
        }
        return { missing: true };
      }

      diagnostics.push(
        themeDiagnostic(
          `Failed to read theme file '${filePath}': ${getErrorMessage(error)}`,
        ),
      );
      return { missing: false };
    }
  }
}

function getDefaultBundledThemeRoots(
  extensionUri: ThemeResolverUri,
): readonly string[] {
  const bundledThemeRoots = [path.join(extensionUri.fsPath, "themes")];
  if (isRepositoryExtensionPackageRoot(extensionUri.fsPath)) {
    // Packaging leaves a copy of the themes here that later gets outdated.
    bundledThemeRoots.unshift(
      path.resolve(extensionUri.fsPath, "..", "..", "themes"),
    );
  }

  return uniquePaths(bundledThemeRoots);
}

/** Without a byte order mark, which editors do not count as a column. */
async function readTextUtf8(filePath: string): Promise<string> {
  return (await readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
}

function parseThemeManifest(
  manifestText: string,
  manifestPath: string,
  diagnostics: DiagnosticMessage[],
): { isValid: boolean; manifest: ThemeManifestValues } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(manifestText);
  } catch (error) {
    diagnostics.push(
      themeDiagnostic(
        `Invalid theme manifest '${manifestPath}': ${getErrorMessage(error)}`,
      ),
    );
    return undefined;
  }

  if (!isRecord(value)) {
    diagnostics.push(
      themeDiagnostic(`Invalid theme manifest '${manifestPath}'.`),
    );
    return undefined;
  }

  const templates = parseTemplateMap(
    value.templates,
    manifestPath,
    diagnostics,
  );
  const id = readRequiredString(value, "id", manifestPath, diagnostics);
  const name = readRequiredString(value, "name", manifestPath, diagnostics);
  const version = readRequiredString(
    value,
    "version",
    manifestPath,
    diagnostics,
  );
  const entryCss = readRequiredString(
    value,
    "entryCss",
    manifestPath,
    diagnostics,
  );
  const schemaVersion = readOptionalString(
    value,
    "schemaVersion",
    manifestPath,
    diagnostics,
  );

  return {
    isValid:
      templates.isValid &&
      id !== undefined &&
      name !== undefined &&
      version !== undefined &&
      entryCss !== undefined,
    manifest: {
      entryCss,
      id,
      name,
      schemaVersion,
      templates: templates.paths,
      version,
    },
  };
}

function parseTemplateMap(
  value: unknown,
  manifestPath: string,
  diagnostics: DiagnosticMessage[],
): { isValid: boolean; paths: Record<string, string> } {
  if (!isRecord(value)) {
    diagnostics.push(
      themeDiagnostic(
        `Invalid theme manifest '${manifestPath}': templates must be an object.`,
      ),
    );
    return { isValid: false, paths: {} };
  }

  let isValid = true;
  const paths: Record<string, string> = {};
  for (const [key, templatePath] of Object.entries(value)) {
    if (typeof templatePath !== "string" || templatePath.trim().length === 0) {
      diagnostics.push(
        themeDiagnostic(
          `Invalid theme manifest '${manifestPath}': templates.${key} must be a non-empty string.`,
        ),
      );
      isValid = false;
      paths[key] = "";
      continue;
    }

    paths[key] = templatePath;
  }

  return { isValid, paths };
}

function readRequiredString(
  value: Record<string, unknown>,
  propertyName: string,
  manifestPath: string,
  diagnostics: DiagnosticMessage[],
): string | undefined {
  const propertyValue = value[propertyName];
  if (typeof propertyValue === "string" && propertyValue.trim().length > 0) {
    return propertyValue;
  }

  diagnostics.push(
    themeDiagnostic(
      `Invalid theme manifest '${manifestPath}': ${propertyName} must be a non-empty string.`,
    ),
  );
  return undefined;
}

function readOptionalString(
  value: Record<string, unknown>,
  propertyName: string,
  manifestPath: string,
  diagnostics: DiagnosticMessage[],
): string | undefined {
  const propertyValue = value[propertyName];
  if (propertyValue === undefined) {
    return undefined;
  }

  if (typeof propertyValue === "string" && propertyValue.trim().length > 0) {
    return propertyValue;
  }

  diagnostics.push(
    themeDiagnostic(
      `Invalid theme manifest '${manifestPath}': ${propertyName} must be a non-empty string when present.`,
    ),
  );
  return undefined;
}

function resolveThemeAssetPath(
  themeRoot: string,
  relativePath: string,
  diagnostics: DiagnosticMessage[],
): string | undefined {
  const resolvedPath = path.resolve(themeRoot, relativePath);
  const resolvedThemeRoot = path.resolve(themeRoot);
  if (
    resolvedPath !== resolvedThemeRoot &&
    !resolvedPath.startsWith(`${resolvedThemeRoot}${path.sep}`)
  ) {
    diagnostics.push(
      themeDiagnostic(
        `Theme asset path '${relativePath}' escapes the theme directory.`,
      ),
    );
    return undefined;
  }

  return resolvedPath;
}

export function isValidThemeId(themeId: string): boolean {
  return (
    themeId.length > 0 &&
    themeId.trim() === themeId &&
    themeId !== "." &&
    themeId !== ".." &&
    !path.isAbsolute(themeId) &&
    !path.win32.isAbsolute(themeId) &&
    !themeId.includes("/") &&
    !themeId.includes("\\")
  );
}

function uniquePaths(paths: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const entry of paths) {
    unique.add(path.resolve(entry));
  }

  return [...unique];
}

function normalizeDirectory(directory: string | undefined): string | undefined {
  if (directory === undefined || directory.length === 0) {
    return undefined;
  }

  return path.resolve(directory);
}

/**
 * Returns the deepest workspace folder that contains `directory`, used as the
 * upper boundary for the ancestor walk so theme discovery never climbs above
 * the opened workspace root. Returns `undefined` when the document lives
 * outside every workspace folder (for example a single opened file).
 */
function findContainingFolder(
  workspaceFolders: readonly ThemeResolverWorkspaceFolder[],
  directory: string,
): string | undefined {
  let containingFolder: string | undefined;
  for (const workspaceFolder of workspaceFolders) {
    const folderPath = path.resolve(workspaceFolder.uri.fsPath);
    if (
      directory === folderPath ||
      directory.startsWith(`${folderPath}${path.sep}`)
    ) {
      if (
        containingFolder === undefined ||
        folderPath.length > containingFolder.length
      ) {
        containingFolder = folderPath;
      }
    }
  }

  return containingFolder;
}

/**
 * Lists `startDirectory` and each ancestor up to (and including) `boundary`,
 * nearest first. Without a boundary the walk stops at the filesystem root, so
 * documents opened without a workspace folder still discover the nearest
 * `.md-hinagata/themes`.
 */
function ancestorDirectories(
  startDirectory: string,
  boundary: string | undefined,
): string[] {
  const directories: string[] = [];
  let current = startDirectory;
  while (true) {
    directories.push(current);
    if (boundary !== undefined && current === boundary) {
      break;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }

    current = parent;
  }

  return directories;
}

function isRepositoryExtensionPackageRoot(extensionRootPath: string): boolean {
  return (
    path.basename(extensionRootPath) === "vscode-extension" &&
    path.basename(path.dirname(extensionRootPath)) === "apps"
  );
}

function themeDiagnostic(message: string): DiagnosticMessage {
  return {
    message,
    source: "theme",
  };
}

function capitalize(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}
