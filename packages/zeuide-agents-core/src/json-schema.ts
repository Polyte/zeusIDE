/**
 * Minimal JSON-Schema type used to declare tool parameters. This is a
 * pragmatic subset (enough for function-calling tool definitions), not a
 * full draft implementation.
 */
export interface JSONSchema {
  type?:
    | 'object'
    | 'array'
    | 'string'
    | 'number'
    | 'integer'
    | 'boolean'
    | 'null';
  description?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  items?: JSONSchema;
  enum?: unknown[];
  default?: unknown;
  additionalProperties?: boolean | JSONSchema;
  [keyword: string]: unknown;
}
