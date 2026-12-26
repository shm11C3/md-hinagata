export const COMMAND_IDS = {
  copyGeneratedHtml: "md-hinagata.copyGeneratedHtml",
  createMissingTemplate: "md-hinagata.createMissingTemplate",
  createThemeFromDefault: "md-hinagata.createThemeFromDefault",
  exportDiagramImages: "md-hinagata.exportDiagramImages",
  exportFullHtml: "md-hinagata.exportFullHtml",
  openThemeFile: "md-hinagata.openThemeFile",
  openGeneratedHtml: "md-hinagata.openGeneratedHtml",
  openPreview: "md-hinagata.openPreview",
  selectTheme: "md-hinagata.selectTheme",
  validateTheme: "md-hinagata.validateTheme",
} as const;

export type CommandId = (typeof COMMAND_IDS)[keyof typeof COMMAND_IDS];
