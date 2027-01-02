/**
 * One reading of the settings flags and records a setup's answers arrive as.
 *
 * A door may collect `--settings.<plugin>.<field> <value>` into either a
 * nested record (a window sending JSON) or a flat one keyed `plugin.field`;
 * the walk reads one shape, so the interpretation lives here rather than in
 * whichever door happened to parse the flags.
 */
export function normalizeSettings(raw: unknown): Record<string, Record<string, unknown>> {
  // SF_FALSIFIER=misread_setup_settings: the flat record read as if it were already nested.
  if (process.env.SF_FALSIFIER === "misread_setup_settings") return {};
  const result: Record<string, Record<string, unknown>> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      result[key] = { ...result[key], ...(value as Record<string, unknown>) };
      continue;
    }
    const dot = key.indexOf(".");
    if (dot > 0 && dot < key.length - 1) {
      const plugin = key.slice(0, dot);
      const field = key.slice(dot + 1);
      (result[plugin] ??= {})[field] = value;
    }
  }
  return result;
}
