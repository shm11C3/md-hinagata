import { randomUUID } from "node:crypto";

export interface WebviewHtmlOptions {
  allowGeneratedInlineStyles?: boolean;
  /** Base of relative URLs in `bodyHtml`. */
  baseHref?: string;
  bodyHtml: string;
  cspSource: string;
  inlineStyles?: readonly string[];
  nonce?: string;
  /** The one script that may run. Scripts in `bodyHtml` never have its nonce. */
  script?: { allowDataImages: boolean; src: string };
  stylesheets?: readonly string[];
  title: string;
}

export function createWebviewHtml(options: WebviewHtmlOptions): string {
  const nonce = options.nonce ?? createNonce();
  const csp = [
    "default-src 'none'",
    `img-src ${options.cspSource}${options.script?.allowDataImages === true ? " data:" : ""}`,
    ...createStyleDirectives(options, nonce),
    `script-src 'nonce-${nonce}'`,
  ].join("; ");

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp};">`,
    ...(options.baseHref === undefined
      ? []
      : [`<base href="${escapeHtml(options.baseHref)}">`]),
    `<title>${escapeHtml(options.title)}</title>`,
    ...createStylesheetLinks(options.stylesheets ?? []),
    ...createInlineStyles(options.inlineStyles ?? [], nonce),
    ...(options.script === undefined
      ? []
      : [
          `<script nonce="${escapeHtml(nonce)}" src="${escapeHtml(options.script.src)}" defer></script>`,
        ]),
    "</head>",
    "<body>",
    options.bodyHtml,
    "</body>",
    "</html>",
  ].join("");
}

function createStyleDirectives(
  options: WebviewHtmlOptions,
  nonce: string,
): string[] {
  if (options.allowGeneratedInlineStyles === true) {
    return [
      `style-src ${options.cspSource}`,
      `style-src-elem ${options.cspSource} 'unsafe-inline'`,
      "style-src-attr 'unsafe-inline'",
    ];
  }

  return [`style-src ${options.cspSource} 'nonce-${nonce}'`];
}

function createInlineStyles(
  styles: readonly string[],
  nonce: string,
): string[] {
  return styles.map(
    (style) =>
      `<style nonce="${escapeHtml(nonce)}">${escapeStyleText(style)}</style>`,
  );
}

function createStylesheetLinks(stylesheets: readonly string[]): string[] {
  return stylesheets.map(
    (stylesheet) => `<link rel="stylesheet" href="${escapeHtml(stylesheet)}">`,
  );
}

function escapeStyleText(value: string): string {
  return value.replace(/<\/style/gi, "<\\/style");
}

export function createNonce(): string {
  return randomUUID().replaceAll("-", "");
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
