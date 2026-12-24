// JSON.parse silently keeps the last duplicate key. A calendar proposal
// containing conflicting write permissions must not pass that way.
export class DuplicateField extends Error {}

export function uniqueJson(source: string): unknown {
  const parsed: unknown = JSON.parse(source);
  // Syntax is already valid. Only track object scopes and decoded keys.
  // Consume a whole quoted token so braces and colons in strings are inert.
  const scopes: Set<string>[] = [];
  let token = '';
  for (const [part] of source.matchAll(/"(?:[^"\\]|\\.)*"|[{}:]/g)) {
    if (part === '{') scopes.push(new Set());
    else if (part === '}') scopes.pop();
    else if (part === ':') {
      const name: string = JSON.parse(token);
      const keys = scopes.at(-1)!;
      if (keys.has(name)) throw new DuplicateField('Use each JSON field only once.');
      keys.add(name);
    } else token = part;
  }
  return parsed;
}
