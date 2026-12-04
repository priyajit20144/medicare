/**
 * Escapes special regular expression characters in user-provided search strings
 * so dynamic MongoDB `$regex` / `new RegExp` filters cannot throw SyntaxError or allow ReDoS.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

