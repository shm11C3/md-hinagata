export const COMMAND_IDS = {
  copyGeneratedHtml: "md-hinagata.copyGeneratedHtml",
  createThemeFromDefault: "md-hinagata.createThemeFromDefault",
  exportDiagramImages: "md-hinagata.exportDiagramImages",
  exportFullHtml: "md-hinagata.exportFullHtml",
  openThemeFile: "md-hinagata.openThemeFile",
  openPreview: "md-hinagata.openPreview",
  selectTheme: "md-hinagata.selectTheme",
  validateTheme: "md-hinagata.validateTheme",
} as const;

export type CommandId = (typeof COMMAND_IDS)[keyof typeof COMMAND_IDS];
