import { isRecord } from "./errors.js";

const JSON_TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

interface ObjectLocation {
  /** Index after the opening brace. */
  contentStart: number;
  /** Tokens of the first entry, and the end of the last one. */
  entries:
    | { colon: number; firstKey: number; firstValue: number; lastEnd: number }
    | undefined;
}

/**
 * Appends entries to the `templates` object of a `theme.json` and keeps all
 * other text. Returns undefined when the file has no such object, or
 * already has one of the entries.
 */
export function addManifestTemplates(
  source: string,
  templates: Readonly<Record<string, string>>,
): string | undefined {
  // Editors save a byte order mark that is not part of the JSON text.
  const byteOrderMark = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = source.slice(byteOrderMark.length);
  const before = readTemplates(text);
  const location = locateTemplates(text);
  if (
    before === undefined ||
    location === undefined ||
    Object.keys(templates).some((key) => Object.hasOwn(before, key))
  ) {
    return undefined;
  }

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const format = (colon: string) =>
    Object.entries(templates).map(
      ([key, path]) => `${JSON.stringify(key)}${colon}${JSON.stringify(path)}`,
    );
  const { contentStart, entries } = location;
  let result: string;
  if (entries === undefined) {
    const lineStart = text.lastIndexOf("\n", contentStart) + 1;
    const indent = /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? "";
    const contentEnd = text.indexOf("}", contentStart);
    const isMultiLine = text.trim().includes("\n");
    const content = isMultiLine
      ? `${newline}${format(": ")
          .map((entry) => `${indent}${indent}${entry}`)
          .join(`,${newline}`)}${newline}${indent}`
      : format(":").join(",");
    result = `${text.slice(0, contentStart)}${content}${text.slice(contentEnd)}`;
  } else {
    // Repeat the whitespace of the first entry.
    const separator = text.slice(contentStart, entries.firstKey);
    const isMultiLine = separator.includes("\n");
    const colon = text.slice(entries.colon, entries.firstValue);
    const lineIndent = separator.slice(separator.lastIndexOf("\n") + 1);
    const between = isMultiLine
      ? `,${newline}${lineIndent}`
      : `,${colon.slice(1)}`;
    const added = format(colon)
      .map((entry) => `${between}${entry}`)
      .join("");
    result = `${text.slice(0, entries.lastEnd)}${added}${text.slice(entries.lastEnd)}`;
  }

  const after = readTemplates(result);
  const isExpected =
    after !== undefined &&
    JSON.stringify(after) === JSON.stringify({ ...before, ...templates });
  return isExpected ? `${byteOrderMark}${result}` : undefined;
}

function readTemplates(text: string): Record<string, unknown> | undefined {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return undefined;
  }
  return isRecord(manifest) && isRecord(manifest.templates)
    ? manifest.templates
    : undefined;
}

/** Finds the object in valid JSON. A repeated key replaces an earlier one. */
function locateTemplates(text: string): ObjectLocation | undefined {
  let location: ObjectLocation | undefined;
  let depth = 0;
  let isInTemplates = false;
  let previous: string | undefined;
  let key: string | undefined;
  let lastEnd = 0;
  let firstKey: number | undefined;
  let colon: number | undefined;
  let firstValue: number | undefined;

  for (const { 0: token, index } of text.matchAll(JSON_TOKEN)) {
    if (isInTemplates && depth === 2) {
      if (token === "}") {
        if (
          location !== undefined &&
          firstKey !== undefined &&
          colon !== undefined &&
          firstValue !== undefined
        ) {
          location.entries = { colon, firstKey, firstValue, lastEnd };
        }
        isInTemplates = false;
      } else if (firstKey === undefined) {
        firstKey = index;
      } else if (colon === undefined) {
        colon = index;
      } else {
        firstValue ??= index;
      }
    }
    lastEnd = index + token.length;

    if (token === "{" || token === "[") {
      depth += 1;
      if (depth === 2 && token === "{" && key === "templates") {
        location = { contentStart: lastEnd, entries: undefined };
        isInTemplates = true;
        firstKey = colon = firstValue = undefined;
      }
    } else if (token === "}" || token === "]") {
      depth -= 1;
    } else if (depth === 1 && token === ":" && previous !== undefined) {
      key = JSON.parse(previous);
    } else if (depth === 1 && token === ",") {
      key = undefined;
    }
    previous = token;
  }
  return location;
}
