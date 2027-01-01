import type { Model } from "./model";

const TOOL = "submit_result";

type JsonSchema = {
  type?: unknown; properties?: Record<string, JsonSchema>; required?: string[];
  items?: JsonSchema; enum?: unknown[]; anyOf?: JsonSchema[];
};
export type ToolSchema = {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean";
  properties?: Record<string, ToolSchema>;
  required?: string[];
  items?: ToolSchema;
  enum?: string[];
};

/** The parts of the Converse API in use. Structural, so this module needs no SDK. */
export type ConverseInput = {
  modelId: string;
  system: { text: string }[];
  messages: { role: "user"; content: { text: string }[] }[];
  inferenceConfig: { maxTokens: number; temperature: number };
  toolConfig: {
    tools: { toolSpec: { name: string; description: string; inputSchema: { json: ToolSchema } } }[];
    toolChoice: { tool: { name: string } };
  };
};
export type ConverseOutput = {
  output?: { message?: { content?: { text?: string; toolUse?: { name?: string; input?: unknown } }[] } };
  stopReason?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
};
export type Converse = (input: ConverseInput, signal: AbortSignal) => Promise<ConverseOutput>;

const unsupported = () => new Error("UNSUPPORTED_SCHEMA");

/** Returns the schema without null, and whether null was allowed. */
function withoutNull(schema: JsonSchema): { schema: JsonSchema; nullable: boolean } {
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((type) => type !== "null");
    if (types.length !== 1 || types.length === schema.type.length) throw unsupported();
    return { schema: { ...schema, type: types[0] }, nullable: true };
  }
  if (!schema.anyOf) return { schema, nullable: false };
  const options = schema.anyOf.filter((option) => option.type !== "null");
  if (options.length !== 1 || options.length === schema.anyOf.length) throw unsupported();
  return { schema: options[0], nullable: true };
}

function convert(schema: JsonSchema): ToolSchema {
  const { type } = schema;
  if (type === "object") {
    if (!schema.properties) throw unsupported();
    const optional = new Set<string>();
    const properties = Object.fromEntries(Object.entries(schema.properties).map(([name, value]) => {
      const child = withoutNull(value);
      if (child.nullable) optional.add(name);
      return [name, convert(child.schema)];
    }));
    return { type, properties, required: (schema.required ?? []).filter((name) => !optional.has(name)) };
  }
  if (type === "array") {
    if (!schema.items) throw unsupported();
    return { type, items: convert(schema.items) };
  }
  if (type !== "string" && type !== "number" && type !== "integer" && type !== "boolean") throw unsupported();
  if (!schema.enum) return { type };
  if (!schema.enum.every((value) => typeof value === "string")) throw unsupported();
  return { type, enum: schema.enum };
}

/**
 * Reduces a Zod JSON Schema to the subset that Nova documents for tools. Length
 * limits and extra properties are not expressible, so Zod must check the reply.
 */
export function toToolSchema(schema: object): ToolSchema {
  const result = convert(schema as JsonSchema);
  if (result.type !== "object") throw unsupported();
  return result;
}

/** Requests structured output through a forced tool. Nova Lite has no native JSON Schema mode. */
export function createBedrockModel({ converse, modelId }: { converse: Converse; modelId: string }): Model {
  return {
    async generate({ system, input, schema, maxTokens, signal }) {
      const reply = await converse({
        modelId,
        system: [{ text: system }],
        messages: [{ role: "user", content: [{ text: input }] }],
        inferenceConfig: { maxTokens, temperature: 0 },
        toolConfig: {
          tools: [{ toolSpec: {
            name: TOOL, description: "Entrega el resultado estructurado.", inputSchema: { json: toToolSchema(schema) },
          } }],
          toolChoice: { tool: { name: TOOL } },
        },
      }, signal);
      const uses = (reply.output?.message?.content ?? []).flatMap((block) => block.toolUse ?? []);
      // A cut reply may look complete. Leave the output undefined so validation rejects it.
      const usable = reply.stopReason !== "max_tokens" && uses.length === 1 && uses[0].name === TOOL;
      return {
        output: usable ? uses[0].input : undefined,
        inputTokens: reply.usage?.inputTokens, outputTokens: reply.usage?.outputTokens,
      };
    },
  };
}
