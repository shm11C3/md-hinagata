import { describe, expect, it } from "vitest";

import { addManifestTemplates } from "./themeManifestText.js";

const ADDED = { h4: "templates/h4.hinagata", hr: "templates/hr.hinagata" };

describe("addManifestTemplates", () => {
  it.each([
    [
      "two spaces",
      '{\n  "templates": {\n    "p": "p.hbs"\n  },\n  "id": "a"\n}\n',
      '{\n  "templates": {\n    "p": "p.hbs",\n    "h4": "templates/h4.hinagata",\n    "hr": "templates/hr.hinagata"\n  },\n  "id": "a"\n}\n',
    ],
    [
      "tabs, CRLF, and a byte order mark",
      '\uFEFF{\r\n\t"templates": {\r\n\t\t"p" : "p.hbs"\r\n\t}\r\n}',
      '\uFEFF{\r\n\t"templates": {\r\n\t\t"p" : "p.hbs",\r\n\t\t"h4": "templates/h4.hinagata",\r\n\t\t"hr": "templates/hr.hinagata"\r\n\t}\r\n}',
    ],
    [
      "one line",
      '{"id": "a", "templates": {"p": "p.hbs"}}',
      '{"id": "a", "templates": {"p": "p.hbs", "h4": "templates/h4.hinagata", "hr": "templates/hr.hinagata"}}',
    ],
    [
      "minified",
      '{"templates":{"p":"p.hbs"}}',
      '{"templates":{"p":"p.hbs","h4":"templates/h4.hinagata","hr":"templates/hr.hinagata"}}',
    ],
    [
      "an empty object",
      '{\n  "templates": {},\n  "id": "a"\n}',
      '{\n  "templates": {\n    "h4": "templates/h4.hinagata",\n    "hr": "templates/hr.hinagata"\n  },\n  "id": "a"\n}',
    ],
    [
      "an empty minified object",
      '{"templates":{}}',
      '{"templates":{"h4":"templates/h4.hinagata","hr":"templates/hr.hinagata"}}',
    ],
    [
      "misleading keys, values, and escapes",
      '{\n  "x": {"templates": {"p": "}"}},\n  "y": ["templates", {"templates": {}}],\n  "z": "\\"templates\\": {",\n  "\\u0074emplates": {\n    "p": "a\\"}{b"\n  }\n}',
      '{\n  "x": {"templates": {"p": "}"}},\n  "y": ["templates", {"templates": {}}],\n  "z": "\\"templates\\": {",\n  "\\u0074emplates": {\n    "p": "a\\"}{b",\n    "h4": "templates/h4.hinagata",\n    "hr": "templates/hr.hinagata"\n  }\n}',
    ],
    [
      "a repeated object, of which the last one counts",
      '{"templates":{"p":"a"},"templates":{"p":"b"}}',
      '{"templates":{"p":"a"},"templates":{"p":"b","h4":"templates/h4.hinagata","hr":"templates/hr.hinagata"}}',
    ],
  ])("keeps the text and format with %s", (_case, source, expected) => {
    expect(addManifestTemplates(source, ADDED)).toBe(expected);
  });

  it.each([
    "{",
    "[]",
    "{}",
    '{"templates": []}',
    '{"templates": "{}"}',
    '{"templates": {"hr": ""}}',
  ])("refuses %s", (source) => {
    expect(addManifestTemplates(source, ADDED)).toBeUndefined();
  });
});
