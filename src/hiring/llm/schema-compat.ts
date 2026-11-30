/**
 * D10.2-C — Offline OpenAI strict structured-output compatibility checks.
 *
 * Checks the documented subset relevant to AgentHire (additionalProperties:false
 * on objects, required covering all properties, recursive nesting, array items,
 * and rejection of open-ended objects). Does NOT guarantee external API acceptance.
 */

export type StrictSchemaIssue = {
  readonly path: string;
  readonly message: string;
};

export type StrictSchemaCheckResult = {
  readonly ok: boolean;
  readonly issues: readonly StrictSchemaIssue[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Recursively validate a JSON Schema fragment against OpenAI strict-mode rules
 * observed for Responses API structured outputs / strict function parameters.
 */
export function checkOpenAiStrictSchema(
  schema: unknown,
  path = "$",
): StrictSchemaCheckResult {
  const issues: StrictSchemaIssue[] = [];
  walk(schema, path, issues);
  return { ok: issues.length === 0, issues };
}

function walk(
  schema: unknown,
  path: string,
  issues: StrictSchemaIssue[],
): void {
  if (!isPlainObject(schema)) {
    issues.push({ path, message: "schema must be an object" });
    return;
  }

  const types = normalizeTypes(schema.type);

  // Union via anyOf / oneOf
  for (const key of ["anyOf", "oneOf"] as const) {
    const variants = schema[key];
    if (Array.isArray(variants)) {
      for (let i = 0; i < variants.length; i++) {
        walk(variants[i], `${path}.${key}[${i}]`, issues);
      }
    }
  }

  if (types.includes("object") || schema.properties !== undefined) {
    if (schema.additionalProperties !== false) {
      issues.push({
        path,
        message:
          "object schemas require additionalProperties to be supplied and false (OpenAI strict)",
      });
    }
    const properties = schema.properties;
    if (!isPlainObject(properties)) {
      issues.push({ path, message: "object schema missing properties object" });
    } else {
      const required = Array.isArray(schema.required)
        ? schema.required.filter((r): r is string => typeof r === "string")
        : [];
      const propKeys = Object.keys(properties);
      for (const key of propKeys) {
        if (!required.includes(key)) {
          issues.push({
            path: `${path}.properties.${key}`,
            message: `property "${key}" must be listed in required[] for OpenAI strict mode`,
          });
        }
        walk(properties[key], `${path}.properties.${key}`, issues);
      }
      for (const key of required) {
        if (!propKeys.includes(key)) {
          issues.push({
            path: `${path}.required`,
            message: `required lists unknown property "${key}"`,
          });
        }
      }
    }
  }

  if (types.includes("array") || schema.items !== undefined) {
    if (schema.items === undefined) {
      issues.push({ path, message: "array schema missing items" });
    } else {
      walk(schema.items, `${path}.items`, issues);
    }
  }
}

function normalizeTypes(type: unknown): string[] {
  if (typeof type === "string") return [type];
  if (Array.isArray(type)) {
    return type.filter((t): t is string => typeof t === "string");
  }
  return [];
}

/** Historical D10.2-B incompatible plan schema shape (negative fixture). */
export const D102B_INCOMPATIBLE_STRUCTURED_INPUTS_SCHEMA = {
  type: ["object", "null"],
  additionalProperties: true,
} as const;

export const D102B_INCOMPATIBLE_PLAN_SCHEMA_FRAGMENT = {
  type: "object",
  properties: {
    structuredInputs: D102B_INCOMPATIBLE_STRUCTURED_INPUTS_SCHEMA,
  },
  required: ["structuredInputs"],
  additionalProperties: false,
} as const;
