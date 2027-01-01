// The fixed values backdrop's completions offer (switch values and operand words), each with its one-line summary,
// and their help pages: `backdrop help VALUE` (help-format v1: line 1, Usage, Description, Examples), made from every
// switch or operand that takes the value, and for what the filters take (looks, measures, colors) by src/library/filterHelp.js. Completions, help and their tests all read valueSpecs and literalValues, so
// a value offered without a summary or a page fails test/utils/helpTopics.test.js. Loads no config or database.
import { filterPage, filterWords } from '../library/filterHelp.js';
import { AUTO_VALUES, PREFER_VALUES, PROJECTM_COMMANDS, RATE_VALUES, SHELLS, VISUALIZER_ACTIONS } from '../commands/actions.js';
import { TOPIC_HELP, VALUE_HELP } from './helpText.js';
import { argumentTerm, fullName, specOf, visibleCommands, visibleOptions } from './help.js';

// The source adapters' names, as the completions offer them when no registry is at hand (help loads no config)
export const SOURCE_NAMES = Object.keys(VALUE_HELP['--source']);

// Value completions by "<command>:<option or argument>" first, then by option alone, in a shell-neutral
// form: a word list, a helper (monitors, resolutions, presets), files matching a pattern, directories, or { by }: one of
// these for each word the command's first operand can be (visualizer auto takes other words than visualizer random),
// with before, the operands its help page's usage line has before the word.
// Anything not listed completes nothing (zsh shows the argument name).
export function valueSpecs(sources = SOURCE_NAMES) {
  const words = key => ({ words: Object.keys(VALUE_HELP[key]) });
  return {
    '--monitor': { helper: 'monitors' },
    '--resolution': { helper: 'resolutions' },
    // Values may hold spaces, so bash takes them one per line
    '--query': { helper: 'queries', lines: true },
    '--tag': { helper: 'tags', lines: true },
    '--where': { helper: 'conditions', lines: true },
    'playlist:name': { helper: 'playlists', lines: true },
    'playlist:--save': { helper: 'playlists', lines: true },
    'playlist:--remove': { helper: 'playlists', lines: true },
    'playlist:--kind': words('playlist:--kind'),
    '--source': { words: sources },
    'list-images:--source': { words: [...sources, 'local'] },
    'list-videos:--source': { words: [...sources, 'local'] },
    '--type': words('--type'),
    '--orientation': words('--orientation'),
    '--min-size': words('--min-size'),
    '--status': words('--status'),
    '--rated': words('--rated'),
    '--min-rating': words('--min-rating'),
    '--playlist': { files: 'm3u' },
    'mode:mode': { words: ['video', 'image', 'toggle'] },
    'tags:prefix': { helper: 'tags', lines: true },
    'tags:--kind': words('tags:--kind'),
    'keep:rating': words('keep:rating'),
    // In this order: an object puts integer-like keys (1, 20) first
    'speed:value': { words: ['reset', '0.5', '0.8', '1', '+0.1', '-0.1'] },
    'dim:value': { words: ['reset', '0', '20', '40', '+10', '-10'] },
    'bounce:value': { words: ['on', 'off', 'toggle', 'reset'] },
    'import:dirs': { directories: true },
    'completion:shell': { words: SHELLS },
    'retry:MONITOR': { helper: 'monitors' },
    'visualizer:action': { words: VISUALIZER_ACTIONS },
    'visualizer:name': {
      by: {
        preset: { helper: 'presets' },
        shots: { helper: 'presets' },
        background: words('visualizer:name:background'),
        auto: { words: AUTO_VALUES },
        prefer: { words: PREFER_VALUES },
        random: words('visualizer:name:random'),
        rate: { words: RATE_VALUES },
        label: words('visualizer:name:label'),
        veil: words('visualizer:name:veil'),
        projectm: { words: PROJECTM_COMMANDS }
      }
    },
    // Two words: after both
    'visualizer:value': { by: { random: { ...words('visualizer:value:random'), before: ['random', 'WHAT'] }, rate: { helper: 'presets' } } },
    'offload:value': { words: ['on', 'off', 'default'] },
    'audio:value': { words: ['server', 'client', 'auto'] },
    '--host': { hosts: true },
    'menu:--style': words('menu:--style')
  };
}

export function specFor(specs, command, name) {
  return specs[`${command.name()}:${name}`] ?? specs[name] ?? null;
}

// An argument's spec, else the choices commander checks it against
export function argumentSpec(specs, command, argument) {
  return specs[`${command.name()}:${argument.name()}`] ?? (argument.argChoices ? { words: argument.argChoices } : null);
}

// An option's spec, else its choices
export function optionSpec(specs, command, option) {
  return specFor(specs, command, option.long) ?? (option.argChoices ? { words: option.argChoices } : null);
}

// The row of a command's Commands or Arguments table naming word among its alternatives (on | off), as fzf-tab's
// preview finds it
function rowSummary(command, word) {
  const spec = specOf(command);
  for (const [term, text] of [...(spec.commands ?? []), ...(spec.arguments ?? [])]) {
    if (term.split(' | ').includes(word)) return text;
  }
  return null;
}

// A value's summary where command takes it through name (a switch's long form or an argument's name), and for an operand
// that follows another ({ by }), after that word
export function valueSummary(command, name, word, after = null) {
  return (after && VALUE_HELP[`${command.name()}:${name}:${after}`]?.[word]) ?? VALUE_HELP[`${command.name()}:${name}`]?.[word] ?? VALUE_HELP[name]?.[word] ?? rowSummary(command, word);
}

// Every fixed word the completions offer: { command, option, argument, word, summary } (summary null when missing), with
// after, the first operand it follows, for one offered after that alone
export function literalValues(program, sources = SOURCE_NAMES) {
  const specs = valueSpecs(sources);
  const values = [];
  for (const command of visibleCommands(program)) {
    for (const option of visibleOptions(command)) {
      if (!option.required && !option.optional) continue;
      for (const word of optionSpec(specs, command, option)?.words ?? []) {
        values.push({ command, option, word: String(word), summary: valueSummary(command, option.long, String(word)) });
      }
    }
    for (const argument of command.registeredArguments) {
      const spec = argumentSpec(specs, command, argument);
      for (const word of spec?.words ?? []) {
        values.push({ command, argument, word: String(word), summary: valueSummary(command, argument.name(), String(word)) });
      }
      for (const [after, { words = [], before = [after] }] of Object.entries(spec?.by ?? {})) {
        for (const word of words) {
          values.push({ command, argument, after, before, word: String(word), summary: valueSummary(command, argument.name(), String(word), after) });
        }
      }
    }
  }
  return values;
}

// The usage line of one use: the command, its required operands, then the value where it goes
function useLine(use) {
  const { command, option, argument, after, before, word } = use;
  if (option) {
    const operands = command.registeredArguments.filter(each => each.required).map(each => argumentTerm(each));
    return [fullName(command), ...operands, `${option.long}=${word}`].join(' ');
  }
  if (after) return [fullName(command), ...before, word].join(' ');
  const operands = command.registeredArguments.map(each => (each === argument ? word : argumentTerm(each)));
  // Trailing optional operands after the value are left out
  const last = operands.indexOf(word);
  return [fullName(command), ...operands.slice(0, last + 1)].join(' ');
}

const PLACEHOLDER = /(^|\s)(\[?[A-Z][A-Z0-9_]*(\.\.\.)?\]?)(?=\s|$)/;

// An example for one use: the command's first example that already has the value, else its first example with the
// switch set to the value, else the usage line when it has no placeholders
function useExample(use) {
  const examples = (specOf(use.command).examples ?? []).map(([text]) => text);
  const words = text => text.split(/\s+/);
  const having = examples.find(text => words(text).includes(use.word) && (!use.option || text.includes(use.option.long)) && (!use.after || words(text).includes(use.after)));
  if (having) return [having, use.summary];
  if (use.option && examples[0] && !examples[0].includes(use.option.long)) return [`${examples[0]} ${use.option.long} ${use.word}`, use.summary];
  const line = useLine(use);
  return PLACEHOLDER.test(line) ? null : [line, use.summary];
}

// backdrop help WORD's page as data: { name, summary, usage, description, examples }, or null for a word no
// switch or operand takes
export function helpTopic(program, word, sources = SOURCE_NAMES) {
  const uses = literalValues(program, sources).filter(use => use.word === word);
  if (!uses.length) {
    const page = filterPage(word);
    return page && { ...page, name: `backdrop ${page.name}` };
  }
  const extra = TOPIC_HELP[word] ?? {};
  const summaries = [...new Set(uses.map(use => use.summary))];
  const summary = extra.summary ?? (summaries.length === 1 ? summaries[0] : null);
  const where = use => `${fullName(use.command)} ${use.after ? use.after : use.option ? use.option.long : argumentTerm(use.argument, { brackets: false })}`;
  // One sentence per meaning, naming every switch or operand that has it; one example per meaning
  const meanings = new Map();
  for (const use of uses) {
    const key = use.summary ?? '(no summary)';
    if (!meanings.has(key)) meanings.set(key, []);
    meanings.get(key).push(use);
  }
  const description = [...meanings].map(([text, group]) => `${group.map(where).join(', ')}: ${text}.`).join(' ');
  const examples = extra.examples ?? [...meanings.values()].map(group => group.map(useExample).find(Boolean)).filter(Boolean).slice(0, 5);
  return { name: `backdrop ${word}`, summary, usage: [...new Set(uses.map(useLine))], description, examples };
}

// Every word with a page, for the tests and the man page
export function topicWords(program, sources = SOURCE_NAMES) {
  return [...new Set([...literalValues(program, sources).map(use => use.word), ...filterWords()])];
}
