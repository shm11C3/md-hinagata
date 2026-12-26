import { createRequire } from "node:module";
import path from "node:path";
import type * as vscode from "vscode";

import { getErrorMessage } from "../utils/errors.js";

export type ThemeSource = "workspace" | "bundled";
export type CssOutputMode = "none" | "separate" | "style-tag" | "inline";
export type LineBreakMode = "markdown" | "br" | "wbr";
export type DiagramMode = "source" | "image";
export type DiagnosticSeverity = "error" | "warning" | "info";
export type DiagnosticSource =
  | "frontmatter"
  | "theme"
  | "template"
  | "markdown"
  | "renderer"
  | "transform";

export interface ThemeManifest {
  schemaVersion?: string;
  id: string;
  name: string;
  version: string;
  entryCss?: string;
  templates: Record<string, string>;
}

export interface ThemePackage {
  id: string;
  name: string;
  version: string;
  source?: ThemeSource;
  css?: string;
  templates: Record<string, string>;
  manifest?: ThemeManifest;
}

export interface TransformOptions {
  sanitize?: boolean;
  allowRawHtml?: boolean;
  /** Returns a complete HTML page instead of a fragment. */
  fullDocument?: {
    /** Page title for documents without a heading. */
    fallbackTitle: string;
  };
}

export interface TransformRequest {
  markdown: string;
  themes: readonly ThemePackage[];
  defaultThemeId?: string;
  options?: TransformOptions;
  diagramImages?: readonly DiagramImage[];
}

/** A rendered image for one diagram block, matched by index and source. */
export interface DiagramImage {
  index: number;
  source: string;
  src: string;
  alt?: string;
  width?: number;
  height?: number;
}

/** A diagram block reported by the transform core, in document order. */
export interface DiagramSource {
  index: number;
  source: string;
}

export interface ParsedFrontmatter {
  theme?: string;
  output?: string;
  cssMode?: string;
  lineBreakMode?: string;
  diagrams?: string;
}

/** One-based positions in UTF-16 code units. The end is exclusive. */
export interface DiagnosticRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface TransformDiagnostic {
  severity: DiagnosticSeverity;
  code?: string;
  message: string;
  source?: DiagnosticSource;
  /** Set for template errors: the template path in the theme directory. */
  file?: string;
  /** Set for template errors: the position in the template file. */
  range?: DiagnosticRange;
}

export interface TransformResponse {
  html: string;
  css?: string;
  resolvedThemeId: string;
  resolvedCssMode: CssOutputMode;
  resolvedLineBreakMode: LineBreakMode;
  /** Always set by the transform core; optional for hand-built responses. */
  resolvedDiagramMode?: DiagramMode;
  frontmatter?: ParsedFrontmatter;
  diagnostics: readonly TransformDiagnostic[];
  /** Diagram blocks to render; present only in `image` mode. */
  diagrams?: readonly DiagramSource[];
  /** Set when the transform failed. Empty HTML alone can be a valid result. */
  failed?: true;
}

export interface WasmTransformModule {
  transformMarkdownJson(
    request: TransformRequest,
  ): TransformResponse | PromiseLike<TransformResponse>;
  validateThemeJson(
    theme: ThemePackage,
  ):
    | readonly TransformDiagnostic[]
    | PromiseLike<readonly TransformDiagnostic[]>;
}

export type WasmTransformModuleLoader = () => Promise<WasmTransformModule>;

export function createWasmModuleLoader(
  extensionUri: vscode.Uri,
): WasmTransformModuleLoader {
  const modulePath = path.join(
    extensionUri.fsPath,
    "wasm",
    "md_hinagata_wasm.js",
  );

  return async () => {
    const require = createRequire(import.meta.url);
    return normalizeWasmModule(require(modulePath));
  };
}

export class TransformService {
  #modulePromise: Promise<WasmTransformModule> | undefined;

  public constructor(private readonly loadModule: WasmTransformModuleLoader) {}

  public async transform(markdown: string): Promise<TransformResponse>;
  public async transform(request: TransformRequest): Promise<TransformResponse>;
  public async transform(
    input: string | TransformRequest,
  ): Promise<TransformResponse> {
    const request =
      typeof input === "string" ? createDefaultRequest(input) : input;

    try {
      const wasmModule = await this.getModule();
      return await wasmModule.transformMarkdownJson(request);
    } catch (error) {
      this.#modulePromise = undefined;
      return createErrorResponse(request, error);
    }
  }

  /** Checks every template of a theme. Rejects when the check cannot run. */
  public async validateTheme(
    theme: ThemePackage,
  ): Promise<readonly TransformDiagnostic[]> {
    try {
      return await (await this.getModule()).validateThemeJson(theme);
    } catch (error) {
      this.#modulePromise = undefined;
      // WASM errors are plain strings.
      throw error instanceof Error ? error : new Error(getErrorMessage(error));
    }
  }

  public dispose(): void {
    this.#modulePromise = undefined;
  }

  private getModule(): Promise<WasmTransformModule> {
    this.#modulePromise ??= this.loadModule();
    return this.#modulePromise;
  }
}

function createDefaultRequest(markdown: string): TransformRequest {
  return {
    defaultThemeId: "default",
    markdown,
    options: {
      allowRawHtml: false,
    },
    themes: [],
  };
}

function createErrorResponse(
  request: TransformRequest,
  error: unknown,
): TransformResponse {
  return {
    diagnostics: [
      {
        message: getErrorMessage(error),
        severity: "error",
        source: "transform",
      },
    ],
    failed: true,
    html: "",
    resolvedCssMode: "style-tag",
    resolvedLineBreakMode: "markdown",
    resolvedThemeId: request.defaultThemeId ?? "",
  };
}

function normalizeWasmModule(moduleValue: unknown): WasmTransformModule {
  return {
    transformMarkdownJson: readWasmFunction(
      moduleValue,
      "transformMarkdownJson",
    ),
    validateThemeJson: readWasmFunction(moduleValue, "validateThemeJson"),
  };
}

function readWasmFunction<TName extends keyof WasmTransformModule>(
  moduleValue: unknown,
  name: TName,
): WasmTransformModule[TName] {
  const module = moduleValue as Partial<WasmTransformModule> & {
    default?: Partial<WasmTransformModule>;
  };
  const candidate = module[name] ?? module.default?.[name];
  if (typeof candidate !== "function") {
    throw new Error(`WASM module does not export ${name}.`);
  }
  return candidate as WasmTransformModule[TName];
}
