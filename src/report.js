// What the action writes for people: the lines of the job summary, and the plural forms of
// the log.

/** `1 file`, `2 files`. */
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A cell of a Markdown table: a path or a value in a code span, its pipes escaped. */
export function cell(text) {
  if (text === null || text === undefined || text === '') return '';
  const value = String(text).replaceAll('|', '\\|');
  return value.includes('`') ? value : `\`${value}\``;
}

/** A Markdown table from its header and rows. */
export function table(header, rows) {
  const line = (cells) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

/** A date of the API as the log shows it, to the second: 2026-12-20T16:35:08Z. */
export function utc(time) {
  if (typeof time !== 'string' || time === '') return null;
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? time : date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** A list of names for a sentence: the first ten, then how many more. */
export function names(list) {
  const shownNames = list.slice(0, 10).join(', ');
  return list.length > 10 ? `${shownNames} and ${list.length - 10} more` : shownNames;
}
