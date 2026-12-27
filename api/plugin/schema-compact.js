// Pure JSON Schema compactor for MCP tools/list wire descriptors.
// Runtime tool execution still validates against the full strict Zod schemas.
import { z } from 'zod';

const STRIP_KEYS = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'pattern',
]);

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Keep one object shape for clients that infer array items from properties.
// The tag selects which of those fields are required for the operation.
function compactOperations(branches, depth) {
  const tags = [];
  const properties = {};
  const anyOf = [];
  for (const branch of branches) {
    const tag = branch?.properties?.type?.const;
    if (branch?.type !== 'object' || typeof tag !== 'string' || !branch.required?.includes('type') || tags.includes(tag)) return null;
    tags.push(tag);
    for (const [key, schema] of Object.entries(branch.properties)) {
      if (key === 'type') continue;
      const field = compactJsonSchema(schema, depth + 1);
      if (properties[key] && JSON.stringify(properties[key]) !== JSON.stringify(field)) return null;
      properties[key] = field;
    }
    const required = branch.required.filter(key => key !== 'type');
    anyOf.push({
      properties: { type: { const: tag } },
      ...(branch.additionalProperties === false ? { propertyNames: { enum: Object.keys(branch.properties) } } : {}),
      ...(required.length ? { required } : {}),
    });
  }
  return {
    type: 'object',
    properties: { type: { type: 'string', enum: tags }, ...properties },
    required: ['type'],
    anyOf,
  };
}

export function compactJsonSchema(node, depth = 0) {
  if (Array.isArray(node)) return node.map(item => compactJsonSchema(item, depth));
  if (!isPlainObject(node)) return node;

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (STRIP_KEYS.has(key)) continue;
    if (key === 'oneOf' && Array.isArray(value)) {
      const operations = compactOperations(value, depth);
      if (operations) {
        Object.assign(out, operations);
        continue;
      }
    }
    if (key === 'additionalProperties' && value === false && depth > 0) continue;
    if (key === 'description' && depth >= 2) continue;
    if (key === 'propertyNames' && isPlainObject(value) && value.type === 'string' && Object.keys(value).length === 1) {
      continue;
    }
    if (key === 'properties' && isPlainObject(value)) {
      const properties = {};
      for (const [propKey, propSchema] of Object.entries(value)) {
        properties[propKey] = compactJsonSchema(propSchema, depth + 1);
      }
      out.properties = properties;
      continue;
    }
    out[key] = compactJsonSchema(value, depth);
  }

  return out;
}

export function compactZodObjectSchema(zodObject, io = 'input') {
  const raw = z.toJSONSchema(zodObject, {
    target: 'draft-7',
    io,
    unrepresentable: 'any',
    reused: 'inline',
  });
  return compactJsonSchema(raw, 0);
}
