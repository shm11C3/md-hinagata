import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DiagramImageFormat,
  DiagramRenderFailure,
} from "../panels/previewMessages.js";
import type { DiagnosticMessage } from "../services/diagnosticsService.js";
import type {
  DiagramImage,
  DiagramSource,
} from "../services/transformService.js";
import { isMissingFileError, isRecord } from "../utils/errors.js";
import { getFileUriDirectory } from "../utils/uri.js";

/** Pixels per CSS pixel in PNG files. */
export const PNG_SCALE = 2;

const IMAGE_FILE_PATTERN = /^mermaid-[0-9a-f]{16}\.(?:png|svg)$/;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
/** The IEND chunk, which ends every PNG. */
const PNG_END = Buffer.from("0000000049454e44ae426082", "hex");
const PNG_HEADER_LENGTH = 24;
const SVG_SIZE_PATTERN = /^<svg [^>]* width="(\d+)" height="(\d+)"/;

/** A diagram without an image. The Preview renders it. */
export interface PendingDiagram {
  key: string;
  source: string;
}

export interface DiagramImageResolution {
  diagnostics: readonly DiagnosticMessage[];
  /** Directory that `images` point into. */
  directory?: string;
  format: DiagramImageFormat;
  images: readonly DiagramImage[];
  pending: readonly PendingDiagram[];
}

export interface DiagramImageServiceOptions {
  getFormat(documentUri: string): DiagramImageFormat;
  isTrusted(): boolean;
  /** Part of the image file names, so an upgrade renders images again. */
  rendererVersion: string;
}

interface ImageSize {
  height: number;
  width: number;
}

interface ImageLocation {
  /** `article.assets` next to `article.md`. */
  directory: string;
  directoryName: string;
}

/**
 * Manages the image files next to documents that opt in with
 * `hinagata.diagrams: image`. The Preview renders the images.
 */
export class DiagramImageService {
  /** Files that the latest version of each document refers to, by directory. */
  readonly #currentFiles = new Map<string, ReadonlySet<string>>();
  #lastTask: Promise<unknown> = Promise.resolve();
  /** The latest `resolve` call of each document. */
  readonly #latestResolves = new Map<string, symbol>();
  readonly #renderFailures = new Map<string, DiagramRenderFailure>();
  readonly #writeFailures = new Map<string, string>();
  /** Files written since activation, by directory. */
  readonly #writtenFiles = new Map<string, Set<string>>();

  public constructor(private readonly options: DiagramImageServiceOptions) {}

  public resolve(
    documentUri: string,
    diagrams: readonly DiagramSource[],
  ): Promise<DiagramImageResolution> {
    const call = Symbol();
    this.#latestResolves.set(documentUri, call);
    return this.runInOrder(() =>
      this.resolveNow(
        documentUri,
        diagrams,
        () => this.#latestResolves.get(documentUri) === call,
      ),
    );
  }

  /** Writes an image that the Preview rendered. `data` is not trusted. */
  public storeImage(
    documentUri: string,
    format: DiagramImageFormat,
    key: string,
    data: string,
  ): Promise<void> {
    return this.runInOrder(() =>
      this.storeImageNow(documentUri, format, key, data),
    );
  }

  /** Remembers a failure, so the Preview does not try the same diagram again. */
  public reportRenderFailure(key: string, failure: DiagramRenderFailure): void {
    this.#renderFailures.set(key, failure);
  }

  /** Makes diagrams that failed to render or write eligible for a retry. */
  public clearFailures(): void {
    this.#renderFailures.clear();
    this.#writeFailures.clear();
  }

  /**
   * Removes generated images that no diagram in the current document refers
   * to. Other files in the directory are never touched.
   */
  public removeUnusedImages(documentUri: string): Promise<number> {
    return this.runInOrder(() => this.removeUnusedImagesNow(documentUri));
  }

  /**
   * Runs file operations one at a time. Otherwise the cleanup of an older
   * refresh could delete an image that a newer refresh has just found.
   */
  private runInOrder<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastTask.then(task);
    this.#lastTask = result.catch(() => undefined);
    return result;
  }

  private async resolveNow(
    documentUri: string,
    diagrams: readonly DiagramSource[],
    isLatest: () => boolean,
  ): Promise<DiagramImageResolution> {
    const format = this.options.getFormat(documentUri);
    if (!this.options.isTrusted()) {
      return createUnavailableResolution(
        diagrams,
        format,
        "Diagram images are not written in untrusted workspaces.",
      );
    }

    const location = getImageLocation(documentUri);
    if (location === undefined) {
      return createUnavailableResolution(
        diagrams,
        format,
        "Save the document to a file to use diagram images.",
      );
    }

    const diagnostics: DiagnosticMessage[] = [];
    const images: DiagramImage[] = [];
    const pending = new Map<string, PendingDiagram>();
    const files = new Set<string>();
    let unrenderedCount = 0;

    for (const { index, source } of diagrams) {
      const key = this.createKey(format, source);
      const fileName = `mermaid-${key}.${format}`;
      const filePath = path.join(location.directory, fileName);
      files.add(fileName);

      const size = await readImageSize(filePath, format);
      const renderFailure = this.#renderFailures.get(key);
      const writeFailure = this.#writeFailures.get(filePath);
      if (size !== undefined) {
        images.push({
          ...size,
          alt: getAccessibleTitle(source),
          index,
          source,
          src: `${encodeURIComponent(location.directoryName)}/${fileName}`,
        });
      } else if (renderFailure !== undefined) {
        diagnostics.push(createRenderWarning(index, renderFailure));
      } else if (writeFailure !== undefined) {
        diagnostics.push(
          createWarning(
            "mermaid-image-write-failed",
            `The image of diagram ${index + 1} could not be written to '${location.directoryName}' (${writeFailure}).`,
          ),
        );
      } else {
        unrenderedCount += 1;
        pending.set(key, { key, source });
      }
    }

    this.#currentFiles.set(location.directory, files);
    if (unrenderedCount > 0) {
      diagnostics.push({
        code: "mermaid-not-rendered",
        message: `${unrenderedCount} ${unrenderedCount === 1 ? "diagram has" : "diagrams have"} no image yet. Open Preview to create the missing images.`,
        severity: "info",
        source: "extension",
      });
    } else {
      await this.removeOutdatedFiles(location.directory, files, isLatest);
    }

    return {
      diagnostics,
      directory: images.length > 0 ? location.directory : undefined,
      format,
      images,
      pending: [...pending.values()],
    };
  }

  private async storeImageNow(
    documentUri: string,
    format: DiagramImageFormat,
    key: string,
    data: string,
  ): Promise<void> {
    const location = getImageLocation(documentUri);
    const fileName = `mermaid-${key}.${format}`;
    if (
      location === undefined ||
      !this.options.isTrusted() ||
      !this.#currentFiles.get(location.directory)?.has(fileName)
    ) {
      return;
    }

    const image = Buffer.from(data, format === "png" ? "base64" : "utf8");
    if (getImageSize(image, format) === undefined) {
      this.reportRenderFailure(key, { reason: "conversion" });
      return;
    }

    await this.write(location, fileName, image);
  }

  private async removeUnusedImagesNow(documentUri: string): Promise<number> {
    const location = getImageLocation(documentUri);
    const currentFiles =
      location === undefined
        ? undefined
        : this.#currentFiles.get(location.directory);
    if (
      location === undefined ||
      currentFiles === undefined ||
      !this.options.isTrusted()
    ) {
      return 0;
    }

    let entries: string[];
    try {
      entries = (await readdir(location.directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name);
    } catch (error) {
      if (isMissingFileError(error)) {
        return 0;
      }
      throw error;
    }

    const unusedFiles = entries.filter(
      (name) => IMAGE_FILE_PATTERN.test(name) && !currentFiles.has(name),
    );
    for (const name of unusedFiles) {
      await rm(path.join(location.directory, name), { force: true });
    }
    return unusedFiles.length;
  }

  private createKey(format: DiagramImageFormat, source: string): string {
    return createHash("sha256")
      .update(
        JSON.stringify([
          this.options.rendererVersion,
          format,
          PNG_SCALE,
          source,
        ]),
      )
      .digest("hex")
      .slice(0, 16);
  }

  private async write(
    location: ImageLocation,
    fileName: string,
    data: Buffer,
  ): Promise<void> {
    const filePath = path.join(location.directory, fileName);
    const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await mkdir(location.directory, { recursive: true });
      await writeFile(temporaryPath, data);
      await rename(temporaryPath, filePath);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      this.#writeFailures.set(filePath, getErrorCode(error));
      return;
    }

    this.#writeFailures.delete(filePath);
    const writtenFiles = this.#writtenFiles.get(location.directory);
    if (writtenFiles === undefined) {
      this.#writtenFiles.set(location.directory, new Set([fileName]));
    } else {
      writtenFiles.add(fileName);
    }
  }

  /**
   * Editing a diagram with Preview open creates an image for each version.
   * Removes the versions that this session wrote and the document no longer
   * uses. Older files stay until the author runs the export command.
   */
  private async removeOutdatedFiles(
    directory: string,
    currentFiles: ReadonlySet<string>,
    isLatest: () => boolean,
  ): Promise<void> {
    const writtenFiles = this.#writtenFiles.get(directory);
    for (const fileName of writtenFiles ?? []) {
      // A newer version of the document may use the file again.
      if (!isLatest()) {
        return;
      }
      if (!currentFiles.has(fileName)) {
        writtenFiles?.delete(fileName);
        await rm(path.join(directory, fileName), { force: true }).catch(
          () => undefined,
        );
      }
    }
  }
}

async function readImageSize(
  filePath: string,
  format: DiagramImageFormat,
): Promise<ImageSize | undefined> {
  try {
    return getImageSize(await readFile(filePath), format);
  } catch {
    return undefined;
  }
}

/**
 * Size in CSS pixels, or undefined when `image` is not a complete generated
 * image, for example because a copy was interrupted.
 */
function getImageSize(
  image: Buffer,
  format: DiagramImageFormat,
): ImageSize | undefined {
  if (format === "svg") {
    const svg = image.toString("utf8");
    const match = SVG_SIZE_PATTERN.exec(svg);
    return match === null || !svg.trimEnd().endsWith("</svg>")
      ? undefined
      : { height: Number(match[2]), width: Number(match[1]) };
  }

  return image.length >= PNG_HEADER_LENGTH &&
    image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) &&
    image.subarray(-PNG_END.length).equals(PNG_END)
    ? {
        height: image.readUInt32BE(20) / PNG_SCALE,
        width: image.readUInt32BE(16) / PNG_SCALE,
      }
    : undefined;
}

/** The author's `accTitle`, which mermaid also uses as the SVG title. */
function getAccessibleTitle(source: string): string | undefined {
  return /^[ \t]*accTitle[ \t]*:[ \t]*(\S.*?)[ \t]*$/m.exec(source)?.[1];
}

function getImageLocation(documentUri: string): ImageLocation | undefined {
  const documentDirectory = getFileUriDirectory(documentUri);
  if (documentDirectory === undefined) {
    return undefined;
  }

  // Other extensions stay in the name, so that `article.md` and
  // `article.markdown` do not share, and clean up, one directory.
  const directoryName = `${path.basename(fileURLToPath(documentUri), ".md")}.assets`;
  return {
    directory: path.join(documentDirectory, directoryName),
    directoryName,
  };
}

function createUnavailableResolution(
  diagrams: readonly DiagramSource[],
  format: DiagramImageFormat,
  reason: string,
): DiagramImageResolution {
  return {
    diagnostics:
      diagrams.length === 0
        ? []
        : [
            {
              code: "mermaid-images-unavailable",
              message: `${reason} Diagrams are shown as source.`,
              severity: "info",
              source: "extension",
            },
          ],
    format,
    images: [],
    pending: [],
  };
}

function createRenderWarning(
  index: number,
  { line, reason }: DiagramRenderFailure,
): DiagnosticMessage {
  const details = {
    conversion: "the image could not be created",
    limit: "the diagram is too large",
    syntax:
      line === undefined ? "syntax error" : `syntax error on line ${line}`,
    unknown: "rendering error",
    "unsupported-diagram": "unknown diagram type",
  }[reason];
  return createWarning(
    "mermaid-render-failed",
    `Diagram ${index + 1} could not be rendered: ${details}.`,
  );
}

function createWarning(code: string, message: string): DiagnosticMessage {
  return {
    code,
    message,
    severity: "warning",
    source: "extension",
  };
}

function getErrorCode(error: unknown): string {
  return isRecord(error) && typeof error.code === "string"
    ? error.code
    : "unknown error";
}
