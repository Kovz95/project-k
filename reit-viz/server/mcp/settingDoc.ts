// A setting as page_runs shows it (a page's run, ./pageTools.ts, or a page's nightly screen, ./pageScreens.ts), read
// off its schema: never a second copy of a default or a choice.
import { z } from "zod";

type Row = Record<string, any>;

/** One of a page's numeric choices: the select's values, its default the page's. */
export const choiceOf = (vals: readonly (number | { value: number })[], dflt: number) => {
  const lits = vals.map((v) => z.literal(typeof v === "number" ? v : v.value));
  return z.union(lits as unknown as [z.ZodLiteral<number>, z.ZodLiteral<number>, ...z.ZodLiteral<number>[]]).default(dflt);
};

export function settingOf(schema: z.ZodTypeAny): Row {
  let s = schema, dflt: unknown, optional = false;
  for (;;) {
    if (s instanceof z.ZodDefault) { dflt = s._def.defaultValue(); s = s._def.innerType; } else if (s instanceof z.ZodOptional) { optional = true; s = s.unwrap(); } else break;
  }
  const out: Row = s instanceof z.ZodEnum ? { type: "choice", choices: [...s.options] }
    : s instanceof z.ZodUnion && (s.options as z.ZodTypeAny[]).every((o) => o instanceof z.ZodLiteral) ? { type: "choice", choices: (s.options as z.ZodLiteral<unknown>[]).map((o) => o.value) }
    : s instanceof z.ZodNumber ? { type: s.isInt ? "whole number" : "number", ...(s.minValue !== null ? { min: s.minValue } : {}), ...(s.maxValue !== null ? { max: s.maxValue } : {}) }
    : s instanceof z.ZodBoolean ? { type: "true or false" }
    : s instanceof z.ZodString ? { type: "text" }
    : s instanceof z.ZodArray ? { type: "list", of: settingOf(s.element), ...(s._def.maxLength ? { at_most: s._def.maxLength.value } : {}) }
    : s instanceof z.ZodObject ? { type: "object", fields: Object.fromEntries(Object.entries(s.shape as z.ZodRawShape).map(([n, f]) => [n, settingOf(f as z.ZodTypeAny)])) }
    : s instanceof z.ZodUnion ? { type: "one of", options: (s.options as z.ZodTypeAny[]).map(settingOf) }
    : s instanceof z.ZodLiteral ? { type: "exactly", value: s.value }
    : s instanceof z.ZodRecord ? { type: "object of names to values" }
    : { type: "value" };
  return { ...out, ...(dflt !== undefined ? { default: dflt } : {}), ...(dflt === undefined && !optional ? { required: true } : {}), ...(schema.description || s.description ? { what: schema.description ?? s.description } : {}) };
}
