/** The same tokens as the web app's src/index.css and its top bar. */
export const color = {
  background: "#141414", card: "#1c1c1e", raised: "#292929", border: "#2e2e2e", hairline: "rgba(255,255,255,0.08)",
  text: "#f2f2f2", muted: "#a3a3a3", primary: "#e50914", gold: "#c8a96b", warning: "#fbbf24", danger: "#f87171", success: "#4ade80",
} as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const radius = 8;
/** Archivo, as on the web. Android needs one family for each weight, so never add fontWeight to these. */
export const font = { regular: "Archivo_400Regular", medium: "Archivo_500Medium", bold: "Archivo_700Bold", black: "Archivo_800ExtraBold" } as const;
