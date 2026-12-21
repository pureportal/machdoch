import type {
  ElicitRequestFormParams,
  ElicitResult,
} from "@modelcontextprotocol/client";
import type {
  RalphInputField,
  RalphInputFieldType,
  RalphInputOption,
  RalphInputResponse,
} from "../ralph.js";

type FieldSchema =
  ElicitRequestFormParams["requestedSchema"]["properties"][string];

const enumOptions = (schema: Record<string, unknown>): RalphInputOption[] => {
  if (Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf)) {
    const choices = (schema.oneOf ?? schema.anyOf) as Array<{
      const: string;
      title: string;
    }>;
    return choices.map((choice) => ({
      value: choice.const,
      label: choice.title,
    }));
  }
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames)
      ? (schema.enumNames as string[])
      : [];
    return (schema.enum as string[]).map((value, index) => ({
      value,
      label: names[index] ?? value,
    }));
  }
  return [];
};

const fieldShape = (
  field: FieldSchema,
): { type: RalphInputFieldType; options: RalphInputOption[] } => {
  if (field.type === "boolean") return { type: "boolean", options: [] };
  if (field.type === "number" || field.type === "integer") {
    return { type: "number", options: [] };
  }
  if (field.type === "array") {
    return { type: "multiselect", options: enumOptions(field.items) };
  }
  const options = enumOptions(field);
  if (options.length > 0) return { type: "select", options };
  return {
    type: "format" in field && field.format === "uri" ? "url" : "text",
    options: [],
  };
};

export const ralphElicitationFields = (
  request: ElicitRequestFormParams,
): RalphInputField[] => {
  const required = new Set(request.requestedSchema.required ?? []);
  return Object.entries(request.requestedSchema.properties).map(
    ([name, field]) => {
      const { type, options } = fieldShape(field);
      return {
        id: name,
        label: field.title ?? name,
        type,
        ...(required.has(name) ? { required: true } : {}),
        ...(field.description ? { help: field.description } : {}),
        ...(options.length > 0 ? { options } : {}),
      };
    },
  );
};

export const ralphElicitationResult = (
  response: RalphInputResponse,
): ElicitResult =>
  response.action === "cancel"
    ? { action: "decline" }
    : {
        action: "accept",
        content: Object.fromEntries(
          Object.entries(response.values ?? {}).filter(
            ([, value]) => value !== null,
          ),
        ) as NonNullable<ElicitResult["content"]>,
      };
