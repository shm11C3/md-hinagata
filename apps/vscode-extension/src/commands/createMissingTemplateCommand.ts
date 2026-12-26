import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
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
  themeResolver: Pick<ThemeResolver, "readTheme" | "resolveTheme">;
}

export interface MissingTemplateFileSystem {
  /** Rejects when the file exists, and leaves no unfinished file. */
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
        `Theme '${theme.themePackage.id}' already lists every template of the default theme. Run 'Validate Current Theme' to check their files.`,
      );
      return undefined;
    }

    created = await chooseTemplates(missing, options);
    if (created.length === 0) {
      return undefined;
    }

    const manifestPath = path.join(theme.rootPath, "theme.json");
    await addTemplatesInTurn(manifestPath, created, options);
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
  const resolutionOptions = {
    documentDirectory: getFileUriDirectory(documentUri),
    isWorkspaceTrusted: true,
  };
  const theme = await themeResolver.readTheme(themeId, resolutionOptions);
  if (theme === undefined) {
    throw new CommandError(`Theme '${themeId}' was not found.`);
  }
  if (theme.source === "bundled") {
    throw new CommandError(
      `Theme '${themeId}' is bundled and cannot be changed. Run 'Create Theme from Default' to get a theme in your workspace.`,
    );
  }
  // Preview falls back to another theme when this one is not usable.
  const { theme: usedTheme } = await themeResolver.resolveTheme(
    themeId,
    resolutionOptions,
  );
  if (usedTheme?.rootPath !== path.dirname(theme.manifestPath)) {
    throw new CommandError(
      `Fix theme '${themeId}' first. ${theme.diagnostics[0]?.message ?? "It cannot be used."}`,
    );
  }
  return usedTheme;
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

let lastAddition: Promise<unknown> = Promise.resolve();

/** Two calls at once would each write `theme.json` without the other entry. */
function addTemplatesInTurn(
  ...args: Parameters<typeof addTemplates>
): Promise<void> {
  const addition = lastAddition.then(() => addTemplates(...args));
  lastAddition = addition.catch(() => {});
  return addition;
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
    if (
      isManifestTouched &&
      !(await restoreManifest(manifestPath, source, fileSystem))
    ) {
      throw new CommandError(
        `Failed to write theme.json, and it could not be restored. Check it before you continue: ${getErrorMessage(error)}`,
      );
    }
    const remainingFiles: string[] = [];
    for (const filePath of createdPaths) {
      try {
        await fileSystem.removeFile(filePath);
      } catch {
        remainingFiles.push(path.basename(filePath));
      }
    }
    if (remainingFiles.length > 0) {
      throw new CommandError(
        `Failed to create templates. Delete these new files before you try again: ${remainingFiles.join(", ")}. ${getErrorMessage(error)}`,
      );
    }
    throw error;
  }
}

/** Resolves to whether the file has its old content, so no entry was added. */
async function restoreManifest(
  manifestPath: string,
  source: string,
  fileSystem: MissingTemplateFileSystem,
): Promise<boolean> {
  try {
    // A file that cannot be written usually still has its content.
    if ((await fileSystem.readFile(manifestPath)) === source) {
      return true;
    }
  } catch {
    // A write that stopped inside a character leaves invalid UTF-8.
  }
  try {
    await fileSystem.writeFile(manifestPath, source);
    return true;
  } catch {
    return false;
  }
}

export const nodeFileSystem: MissingTemplateFileSystem = {
  createFile: async (filePath, content) => {
    await mkdir(path.dirname(filePath), { recursive: true });
    const file = await open(filePath, "wx");
    try {
      await file.writeFile(content, "utf8");
    } catch (error) {
      await rm(filePath, { force: true });
      throw error;
    } finally {
      await file.close();
    }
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
  readFile: async (filePath) => {
    const bytes = await readFile(filePath);
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      );
    } catch {
      // Writing replacement characters back would damage the file.
      throw new CommandError(
        `Save '${path.basename(filePath)}' as UTF-8 first.`,
      );
    }
  },
  removeFile: (filePath) => rm(filePath, { force: true }),
  writeFile: (filePath, content) => writeFile(filePath, content, "utf8"),
};
