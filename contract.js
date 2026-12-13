export function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}
export const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
  && [Object.prototype, null].includes(Object.getPrototypeOf(x));
export const integer = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
export function keys(value, required, optional = []) {
  const allowed = [...required, ...optional];
  return object(value) && required.every(k => Object.hasOwn(value,k))
    && Object.keys(value).every(k => allowed.includes(k));
}

// Narrow, closed JSON Schema vocabulary used by the published networks.
export function checkSchema(schema) {
  requireThat(keys(schema, ['type','properties','required','additionalProperties'])
    && schema.type === 'object' && object(schema.properties)
    && schema.additionalProperties === false && Array.isArray(schema.required)
    && new Set(schema.required).size === schema.required.length
    && schema.required.every(k => Object.hasOwn(schema.properties,k)), 'Invalid object schema.');
  for (const rule of Object.values(schema.properties)) {
    const ok = rule?.type === 'boolean' ? keys(rule,['type'])
      : rule?.type === 'integer' ? keys(rule,['type','minimum','maximum'])
        && integer(rule.minimum,0,100000) && integer(rule.maximum,rule.minimum,100000)
      : rule?.type === 'string' && (keys(rule,['type','enum']) && Array.isArray(rule.enum)
        && rule.enum.length && rule.enum.every(s => typeof s === 'string')
        || keys(rule,['type','minLength','maxLength']) && integer(rule.minLength,0,200)
        && integer(rule.maxLength,rule.minLength,200));
    requireThat(ok, 'Unsupported argument schema.');
  }
}
export function validate(schema, params) {
  checkSchema(schema);
  requireThat(keys(params, schema.required, Object.keys(schema.properties)), 'Missing or unexpected argument.');
  for (const [name,value] of Object.entries(params)) {
    const rule = schema.properties[name];
    const ok = rule.type === 'integer' ? integer(value,rule.minimum,rule.maximum)
      : rule.type === 'boolean' ? typeof value === 'boolean'
      : typeof value === 'string' && (rule.enum ? rule.enum.includes(value)
        : integer(value.trim().length,rule.minLength,rule.maxLength) && value.length <= rule.maxLength);
    requireThat(ok, `Invalid value for ${name}.`);
  }
}

export const plainSchema = properties => ({
  type:'object', properties, required:Object.keys(properties), additionalProperties:false
});
export const filters = plainSchema({
  objective:{type:'string',enum:['cost','latency','capacity']},
  demand:{type:'integer',minimum:1,maximum:15000},
  limit:{type:'integer',minimum:1,maximum:5000},
  budget:{type:'integer',minimum:0,maximum:2000},
  reserve:{type:'boolean'}
});
export const requestSchema = plainSchema({
  goal:{type:'string',minLength:1,maxLength:140},
  demand:{type:'integer',minimum:1,maximum:5000},
  limit:filters.properties.limit, budget:filters.properties.budget, reserve:{type:'boolean'}, burst:{type:'boolean'}
});
export const peakSchema = plainSchema({demand:requestSchema.properties.demand});
export const emptySchema = plainSchema({});
