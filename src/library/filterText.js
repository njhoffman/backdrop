// Playlist filters written as text, as display.schedule's `filter:` takes them: field:value terms separated by spaces,
// a value with spaces in double quotes (tag:dark query:"ocean waves" keywords:night). A field given more than once
// adds to its list. Returns { tag?, query?, keywords? } with lists of text; throws on any other term.
export const FILTER_FIELDS = ['tag', 'query', 'keywords'];

export function parseFilterText(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('field:value terms such as tag:dark');
  const filter = {};
  const terms = /\s*([^\s:]+):(?:"([^"]*)"|(\S+))\s*|\s*(\S+)\s*/gy;
  for (const match of text.trim().matchAll(terms)) {
    const [, field, quoted, plain, stray] = match;
    if (stray !== undefined) throw new Error(`field:value terms, not ${JSON.stringify(stray)}`);
    if (!FILTER_FIELDS.includes(field)) throw new Error(`tag:, query: or keywords: terms, not ${field}:`);
    const value = (quoted ?? plain).trim();
    if (!value) throw new Error(`a value after ${field}:`);
    (filter[field] ??= []).push(value);
  }
  return filter;
}
