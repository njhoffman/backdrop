import { stripVTControlCharacters } from 'node:util';

// --help in help-format v1 (the layout every one of the user's tools shares): line 1 `NAME [SUB] - summary`, then
// Usage, Description, Commands, Arguments, Switches, Examples and See also, each optional but Usage. The text comes
// from the command tree and src/utils/helpText.js; the man page, README usage and completions read the same.

const STYLES = {
  heading: ['\x1b[1m', '\x1b[22m'],
  name: ['\x1b[36m', '\x1b[39m'],
  placeholder: ['\x1b[4m', '\x1b[24m'],
  dim: ['\x1b[2m', '\x1b[22m']
};

const visible = text => stripVTControlCharacters(text).length;

// The width to wrap to: an fzf preview's, else the terminal's, at most 100; 80 when nothing says
export function helpWidth(env = process.env, stream = process.stdout) {
  for (const value of [env.FZF_PREVIEW_COLUMNS, env.COLUMNS, stream?.columns]) {
    const columns = Number.parseInt(value, 10);
    if (columns > 0) return Math.min(columns, 100);
  }
  return 80;
}

// Colored on a terminal or with CLICOLOR_FORCE (previews pipe the help); NO_COLOR turns it off
export function helpColors(env = process.env, stream = process.stdout) {
  if (env.NO_COLOR) return false;
  if (env.CLICOLOR_FORCE && env.CLICOLOR_FORCE !== '0') return true;
  return Boolean(stream?.isTTY);
}

// True when the arguments ask only for help, which then needs no config, database or daemon
export function asksForHelp(args) {
  const end = args.indexOf('--');
  const before = end === -1 ? args : args.slice(0, end);
  return before[0] === 'help' || before.includes('-h') || before.includes('--help');
}

function painter(color) {
  return (kind, text) => (color && text ? `${STYLES[kind][0]}${text}${STYLES[kind][1]}` : text);
}

// Words of a term (a switch, a placeholder, a literal value or a usage line), each styled: switch and command names in
// the accent color, UPPERCASE placeholders underlined; "switches" in [switches] stays plain
function styleTerm(text, paint) {
  return text.replace(/(--?[a-z][\w-]*)|(\b[A-Z][A-Z0-9_]*(?:x[A-Z]+)?\b(?:\.\.\.)?)|(\b[a-z][\w.:-]*\b)/g, (match, flag, placeholder, word) => {
    if (flag) return paint('name', flag);
    if (placeholder) return paint('placeholder', placeholder);
    if (word === 'switches') return word;
    return paint('name', word);
  });
}

// The index where a description's closing parenthetical (its allowed values and default) starts, or -1
function trailingGroup(text) {
  if (!text.endsWith(')')) return -1;
  let depth = 0;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (text[index] === ')') depth += 1;
    if (text[index] === '(') depth -= 1;
    if (depth === 0) return index;
  }
  return -1;
}

// Prose as styled words: switches named in it in the accent color, the closing parenthetical dim
function proseWords(text, paint) {
  const group = trailingGroup(text);
  const words = [];
  const pattern = /\S+/g;
  let match;
  while ((match = pattern.exec(text))) {
    let word = match[0];
    if (group !== -1 && match.index >= group) word = paint('dim', word);
    else word = word.replace(/(^|[(/])(--?[a-z][\w-]*)/g, (_, lead, flag) => `${lead}${paint('name', flag)}`);
    words.push(word);
  }
  return words;
}

// Styled words in lines of at most `width` visible columns
function wrapWords(words, width) {
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line && visible(line) + 1 + visible(word) > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

function paragraph(text, { indent, width, paint }) {
  return text.trim().split(/\n\s*\n/).flatMap((block, index) => [
    ...(index ? [''] : []),
    ...wrapWords(proseWords(block.replace(/\s+/g, ' '), paint), Math.max(20, width - indent)).map(line => `${' '.repeat(indent)}${line}`)
  ]);
}

// Two columns: the terms at indent 2, every description in one column, continuing there when it wraps
function table(rows, { column, width, paint }) {
  const room = Math.max(20, width - column);
  return rows.flatMap(([term, description]) => {
    const styled = `  ${styleTerm(term, paint)}`;
    const lines = wrapWords(proseWords(description ?? '', paint), room);
    if (term.length + 4 > column) return [styled, ...lines.map(line => `${' '.repeat(column)}${line}`)];
    return lines.length
      ? lines.map((line, index) => (index ? `${' '.repeat(column)}${line}` : `${styled}${' '.repeat(column - term.length - 2)}${line}`))
      : [styled];
  });
}

// The term of a switch: "-m, --monitor=NAME", "--rated[=ORIENTATION]", "--query=QUERY..."
export function switchTerm(option) {
  const value = /[<[]([^>\]]+)[>\]]/.exec(option.flags)?.[1];
  let term = option.short ? `${option.short}, ${option.long}` : option.long;
  if (value) {
    const variadic = value.endsWith('...');
    const name = value.replace(/\.\.\.$/, '');
    const placeholder = /[A-Z]/.test(name) ? name : name.toUpperCase();
    const text = `${placeholder}${variadic ? '...' : ''}`;
    term += option.optional ? `[=${text}]` : `=${text}`;
  }
  return term;
}

// A switch's description, with its allowed values and default last in parentheses when the text does not give them
export function switchText(option) {
  const text = option.description ?? '';
  const extra = [];
  if (option.argChoices?.length && !/\([^()]*\)$/.test(text)) extra.push(option.argChoices.join(', '));
  const value = option.defaultValue;
  if (value !== undefined && typeof value !== 'boolean' && !/default/.test(text)) extra.push(`default: ${Array.isArray(value) ? value.join(' ') : value}`);
  return withExtra(text, extra);
}

// text with extra (allowed values, the default) in its closing parentheses: one group, merged into a group the text
// already ends with (`(images, videos, both; default: both)`), as help-format v1 has them
function withExtra(text, extra) {
  if (!extra.length) return text;
  return /\([^()]*\)$/.test(text) ? `${text.slice(0, -1)}; ${extra.join('; ')})` : `${text} (${extra.join('; ')})`;
}

// The placeholder an operand shows in usage and Arguments: <value> as VALUE, [dirs...] as [DIRS...]
export function argumentTerm(argument, { brackets = true } = {}) {
  const name = `${argument.name().toUpperCase()}${argument.variadic ? '...' : ''}`;
  if (!brackets || argument.required) return name;
  return `[${name}]`;
}

function argumentText(argument) {
  const text = argument.description ?? '';
  const extra = [];
  if (argument.argChoices?.length && !/\([^()]*\)$/.test(text)) extra.push(argument.argChoices.join(', '));
  if (argument.defaultValue !== undefined && !/default/.test(text)) extra.push(`default: ${argument.defaultValue}`);
  return withExtra(text, extra);
}

// The help text a command has in src/utils/helpText.js
export function specOf(command) {
  return command._backdropHelp ?? {};
}

export function fullName(command) {
  const names = [];
  for (let current = command; current; current = current.parent) names.unshift(current.name());
  return names.join(' ');
}

export function usageLines(command) {
  const spec = specOf(command);
  if (spec.usage) return spec.usage;
  const args = command.registeredArguments.map(argument => argumentTerm(argument));
  const switches = command.options.some(option => !option.hidden) ? ['[switches]'] : [];
  return [[fullName(command), ...args, ...switches].join(' ')];
}

export function visibleOptions(command) {
  return command.options.filter(option => !option.hidden);
}

export function argumentRows(command) {
  const spec = specOf(command);
  if (spec.arguments) return spec.arguments;
  return command.registeredArguments.filter(argument => argument.description).map(argument => [argumentTerm(argument, { brackets: false }), argumentText(argument)]);
}

export function visibleCommands(program) {
  return program.commands.filter(command => !command._hidden);
}

// help-format v1 for a command, or for the program with its Commands list and the closing pointer
export function formatHelp(command, { width = 80, color = false, filters = null } = {}) {
  const paint = painter(color);
  const spec = specOf(command);
  const root = !command.parent;
  const name = fullName(command);
  const summary = command.summary() || command.description();
  const sections = [[`${paint('name', name)} - ${summary}`]];
  const options = visibleOptions(command).map(option => [switchTerm(option), switchText(option)]);
  if (root) options.push(['-h, --help', 'Print this help, or a command\'s with backdrop COMMAND --help']);
  const commands = root
    ? visibleCommands(command).map(sub => [sub.name(), sub.summary() || sub.description()])
    : (spec.commands ?? []);
  const args = root ? [] : argumentRows(command);
  const terms = [...commands, ...args, ...options].map(([term]) => term.length);
  const column = Math.min(Math.max(0, ...terms) + 4, 30);
  const layout = { column, width, paint };
  const heading = text => paint('heading', `${text}:`);

  sections.push([heading('Usage'), ...usageLines(command).map(line => `  ${styleTerm(line, paint)}`)]);
  const description = command.summary() ? command.description() : '';
  if (description) sections.push([heading('Description'), ...paragraph(description, { indent: 2, width, paint })]);
  if (commands.length) sections.push([heading('Commands'), ...table(commands, layout)]);
  if (args.length) sections.push([heading('Arguments'), ...table(args, layout)]);
  // The one section for a syntax the commands share
  if (root && filters) sections.push([heading('Filters'), ...paragraph(filters.note, { indent: 2, width, paint }), ...table(filters.rows, { ...layout, column: Math.max(...filters.rows.map(([term]) => term.length)) + 4 })]);
  if (options.length) {
    const global = root ? [] : [`  Global switches: ${paint('name', 'backdrop --help')}`];
    sections.push([heading('Switches'), ...table(options, layout), ...global]);
  }
  if (spec.examples?.length) {
    sections.push([heading('Examples'), ...spec.examples.flatMap(([example, explanation]) => [
      `  ${example}`,
      ...paragraph(explanation, { indent: 6, width, paint: painter(false) })
    ])]);
  }
  if (spec.seeAlso?.length) {
    sections.push([heading('See also'), ...wrapWords(spec.seeAlso.map((entry, index, all) => `${paint('name', entry)}${index < all.length - 1 ? ',' : ''}`), width - 2).map(line => `  ${line}`)]);
  }
  if (root) sections.push([`Run ${paint('name', 'backdrop COMMAND --help')} for details.`]);
  return `${sections.map(lines => lines.join('\n')).join('\n\n')}\n`;
}

// help-format v1 for a value's page (src/utils/helpTopics.js): line 1, Usage, Description and Examples
export function formatTopic(topic, { width = 80, color = false } = {}) {
  const paint = painter(color);
  const heading = text => paint('heading', `${text}:`);
  const sections = [
    [`${paint('name', topic.name)} - ${topic.summary}`],
    [heading('Usage'), ...topic.usage.map(line => `  ${styleTerm(line, paint)}`)],
    [heading('Description'), ...paragraph(topic.description, { indent: 2, width, paint })]
  ];
  if (topic.examples.length) {
    sections.push([heading('Examples'), ...topic.examples.flatMap(([example, explanation]) => [
      `  ${example}`,
      ...paragraph(explanation, { indent: 6, width, paint: painter(false) })
    ])]);
  }
  return `${sections.map(lines => lines.join('\n')).join('\n\n')}\n`;
}
