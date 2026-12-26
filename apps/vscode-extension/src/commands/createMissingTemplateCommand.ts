import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  type CurrentDocumentState,
  getRequestedThemeId,
  isThemeUnknown,
  THEME_UNKNOWN_MESSAGE,
} from "../services/documentStateService.js";
import type {
  ResolvedTheme,
  ThemeResolver,
} from "../services/themeResolver.js";
import {
  getErrorMessage,
  isMissingFileError,
  isRecord,
} from "../utils/errors.js";
import { addManifestTemplates } from "../utils/themeManifestText.js";
import { getFileUriDirectory } from "../utils/uri.js";

export interface MissingTemplateItem {
  description: string;
  label: string;
}

export interface CreateMissingTemplateOptions {
  /** `{ templateKeys: string[] }` skips the picker. */
  args?: unknown;
  documentUri: string;
  fileSystem?: MissingTemplateFileSystem;
  /** Whether an editor has unsaved changes in the file. */
  hasUnsavedChanges(filePath: string): boolean;
  isTrusted: boolean;
  notifier: {
    showErrorMessage(message: string): unknown;
    showInformationMessage(message: string): unknown;
    showWarningMessage(message: string): unknown;
  };
  /** Called after `theme.json` was written outside of an editor. */
  onManifestChanged(manifestPath: string): unknown;
  openFile(filePath: string): PromiseLike<unknown>;
  pickTemplates(
    items: readonly MissingTemplateItem[],
  ): PromiseLike<readonly MissingTemplateItem[] | undefined>;
  refreshDocument(uri: string): Promise<CurrentDocumentState | undefined>;
  themeResolver: Pick<ThemeResolver, "readTheme">;
}

export interface MissingTemplateFileSystem {
  /** Rejects when the file exists. */
  createFile(filePath: string, content: string): Promise<void>;
  exists(filePath: string): Promise<boolean>;
  readFile(filePath: string): Promise<string>;
  removeFile(filePath: string): Promise<void>;
  writeFile(filePath: string, content: string): Promise<void>;
}

interface NewTemplate {
  content: string;
  filePath: string;
  key: string;
  relativePath: string;
}

/** An expected reason to stop, whose message is shown as it is. */
class CommandError extends Error {}

/** Resolves to the created template keys. */
export async function createMissingTemplate(
  options: CreateMissingTemplateOptions,
): Promise<readonly string[] | undefined> {
  const { documentUri, notifier } = options;
  if (!options.isTrusted) {
    notifier.showWarningMessage(
      "Workspace themes are disabled in untrusted workspaces. Trust this workspace to create templates.",
    );
    return undefined;
  }

  let created: readonly NewTemplate[];
  try {
    const theme = await readWorkspaceTheme(options);
    const missing = await findMissingTemplates(theme, options);
    if (missing.length === 0) {
      notifier.showInformationMessage(
        `Theme '${theme.themePackage.id}' has every template of the default theme.`,
      );
      return undefined;
    }

    created = await chooseTemplates(missing, options);
    if (created.length === 0) {
      return undefined;
    }

    const manifestPath = path.join(theme.rootPath, "theme.json");
    await addTemplates(manifestPath, created, options);
    options.onManifestChanged(manifestPath);
    notifier.showInformationMessage(
      `Created ${created.length === 1 ? `template '${created[0]?.key}'` : `${created.length} templates`} in theme '${theme.themePackage.id}'.`,
    );
  } catch (error) {
    notifier.showErrorMessage(
      error instanceof CommandError
        ? error.message
        : `Failed to create templates: ${getErrorMessage(error)}`,
    );
    return undefined;
  }

  try {
    await options.refreshDocument(documentUri);
    if (created.length === 1 && created[0] !== undefined) {
      await options.openFile(created[0].filePath);
    }
  } catch (error) {
    notifier.showWarningMessage(
      `The templates were created, but VS Code could not show them: ${getErrorMessage(error)}`,
    );
  }
  return created.map(({ key }) => key);
}

async function readWorkspaceTheme({
  documentUri,
  refreshDocument,
  themeResolver,
}: CreateMissingTemplateOptions): Promise<ResolvedTheme> {
  const state = await refreshDocument(documentUri);
  if (state === undefined) {
    throw new CommandError("The Markdown document has changed. Try again.");
  }
  if (isThemeUnknown(state)) {
    throw new CommandError(THEME_UNKNOWN_MESSAGE);
  }

  const themeId = getRequestedThemeId(state);
  const theme = await themeResolver.readTheme(themeId, {
    documentDirectory: getFileUriDirectory(documentUri),
    isWorkspaceTrusted: true,
  });
  if (theme === undefined) {
    throw new CommandError(`Theme '${themeId}' was not found.`);
  }
  if (theme.source === "bundled") {
    throw new CommandError(
      `Theme '${themeId}' is bundled and cannot be changed. Run 'Create Theme from Default' to get a theme in your workspace.`,
    );
  }
  if (theme.contents === undefined) {
    throw new CommandError(
      `Fix theme.json of theme '${themeId}' first. It is not valid JSON.`,
    );
  }
  return theme.contents;
}

async function findMissingTemplates(
  theme: ResolvedTheme,
  { themeResolver }: CreateMissingTemplateOptions,
): Promise<NewTemplate[]> {
  // Without trust, only bundled themes are read.
  const defaultTheme = await themeResolver.readTheme("default", {
    isWorkspaceTrusted: false,
  });
  const { manifest, templates } = defaultTheme?.contents?.themePackage ?? {};
  if (manifest === undefined || templates === undefined) {
    throw new CommandError("The bundled default theme is not available.");
  }

  const existingKeys = theme.themePackage.manifest?.templates ?? {};
  return Object.entries(manifest.templates).flatMap(([key, relativePath]) => {
    const content = templates[key];
    return content === undefined || Object.hasOwn(existingKeys, key)
      ? []
      : [
          {
            content,
            filePath: path.join(theme.rootPath, relativePath),
            key,
            relativePath,
          },
        ];
  });
}

async function chooseTemplates(
  missing: readonly NewTemplate[],
  { args, pickTemplates }: CreateMissingTemplateOptions,
): Promise<NewTemplate[]> {
  let keys: readonly unknown[];
  if (isRecord(args) && Array.isArray(args.templateKeys)) {
    keys = args.templateKeys;
    const unknownKey = keys.find(
      (key) => !missing.some((template) => template.key === key),
    );
    if (unknownKey !== undefined) {
      throw new CommandError(`Template '${unknownKey}' is not missing.`);
    }
  } else {
    const items = await pickTemplates(
      missing.map(({ key, relativePath }) => ({
        description: relativePath,
        label: key,
      })),
    );
    keys = items?.map(({ label }) => label) ?? [];
  }
  return missing.filter(({ key }) => keys.includes(key));
}

/** Creates the files first, so that no manifest entry lacks its file. */
async function addTemplates(
  manifestPath: string,
  templates: readonly NewTemplate[],
  {
    fileSystem = nodeFileSystem,
    hasUnsavedChanges,
  }: CreateMissingTemplateOptions,
): Promise<void> {
  if (hasUnsavedChanges(manifestPath)) {
    throw new CommandError("Save theme.json first, then try again.");
  }
  const source = await fileSystem.readFile(manifestPath);
  const updated = addManifestTemplates(
    source,
    Object.fromEntries(
      templates.map(({ key, relativePath }) => [key, relativePath]),
    ),
  );
  if (updated === undefined) {
    throw new CommandError(
      "The templates could not be added to theme.json. Check its 'templates' object and try again.",
    );
  }
  for (const { filePath, relativePath } of templates) {
    if (await fileSystem.exists(filePath)) {
      throw new CommandError(
        `'${relativePath}' already exists in the theme. Add it to theme.json, or rename it and try again.`,
      );
    }
  }

  const createdPaths: string[] = [];
  let isManifestTouched = false;
  try {
    for (const { content, filePath } of templates) {
      await fileSystem.createFile(filePath, content);
      createdPaths.push(filePath);
    }
    isManifestTouched = true;
    await fileSystem.writeFile(manifestPath, updated);
  } catch (error) {
    if (isManifestTouched) {
      // Keeps the files when this fails, because entries may refer to them.
      await fileSystem.writeFile(manifestPath, source);
    }
    for (const filePath of createdPaths) {
      await fileSystem.removeFile(filePath);
    }
    throw error;
  }
}

const nodeFileSystem: MissingTemplateFileSystem = {
  createFile: async (filePath, content) => {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content, { encoding: "utf8", flag: "wx" });
  },
  exists: async (filePath) => {
    try {
      await stat(filePath);
      return true;
    } catch (error) {
      if (isMissingFileError(error)) {
        return false;
      }
      throw error;
    }
  },
  readFile: (filePath) => readFile(filePath, "utf8"),
  removeFile: (filePath) => rm(filePath, { force: true }),
  writeFile: (filePath, content) => writeFile(filePath, content, "utf8"),
};
