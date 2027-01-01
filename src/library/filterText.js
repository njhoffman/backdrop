// Playlist filters written as text, as display.schedule's `filter:` takes them: field:value terms separated by spaces,
// a value with spaces in double quotes (tag:dark query:"ocean waves" keywords:night
// where:"dark blue>30%"; where: takes a condition, src/library/where.js). A field given more than once
// adds to its list. Returns { tag?, query?, keywords?, where? } with lists of text; throws on any other term.
import { parseWhere } from './where.js';

// The lists a filter is made of, in every place that takes one
export const FILTER_FIELDS = ['tag', 'query', 'keywords', 'where'];

export function parseFilterText(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('field:value terms such as tag:dark');
  const filter = {};
  const terms = /\s*([^\s:]+):(?:"([^"]*)"|(\S+))\s*|\s*(\S+)\s*/gy;
  for (const match of text.trim().matchAll(terms)) {
    const [, field, quoted, plain, stray] = match;
    if (stray !== undefined) throw new Error(`field:value terms, not ${JSON.stringify(stray)}`);
    if (!FILTER_FIELDS.includes(field)) throw new Error(`tag:, query:, keywords: or where: terms, not ${field}:`);
    const value = (quoted ?? plain).trim();
    if (!value) throw new Error(`a value after ${field}:`);
    if (field === 'where') parseWhere(value);
    (filter[field] ??= []).push(value);
  }
  return filter;
}
