import { conditionExamples, conditionStarts } from '../library/filterHelp.js';
import { PlaylistService } from '../services/PlaylistService.js';
import { SHELLS } from './actions.js';
import fs from 'fs';
import { SourceRegistry } from '../sources/SourceRegistry.js';
import { reservedPresets } from '../display/daemon/Screensaver.js';
import { statePath } from '../display/runtimeFiles.js';
import { listedPresets } from '../visualizer/layouts.js';
import { presetInfo } from '../visualizer/settings.js';
import { argumentSpec, helpTopic, literalValues, optionSpec, topicWords, valueSpecs, valueSummary } from '../utils/helpTopics.js';

export { SHELLS };

// Values completed from the library: saved search queries (newest first, one per spelling, since --query
// ignores case) and tags (most used first). The scripts run these with the sqlite3 CLI, and the hidden
// `backdrop complete-values <kind>` (slower: a Node start per Tab) without it.
export const COMPLETION_SQL = {
  queries: 'SELECT query FROM searches GROUP BY query COLLATE NOCASE ORDER BY MAX(id) DESC',
  tags: 'SELECT tag FROM media_tags GROUP BY tag ORDER BY COUNT(*) DESC, tag',
  // zsh's lists, VALUE:DESCRIPTION with the value's colons escaped (_describe's form): how many items, results
  'query-counts': `SELECT replace(s.query, ':', '\\:') || ':saved search, ' || COUNT(DISTINCT r.media_id) || ' results'
    FROM searches s LEFT JOIN search_results r ON r.search_id = s.id GROUP BY s.query COLLATE NOCASE ORDER BY MAX(s.id) DESC`,
  'tag-counts': `SELECT replace(tag, ':', '\\:') || ':' || COUNT(*) || (CASE COUNT(*) WHEN 1 THEN ' item' ELSE ' items' END)
    FROM media_tags WHERE origin != 'look' GROUP BY tag ORDER BY COUNT(*) DESC, tag`,
  // The named looks, each with its words too, which the looks setting keeps (DatabaseManager.setLooks)
  'look-counts': `SELECT replace(t.tag, ':', '\\:') || ':' || COUNT(*) || (CASE COUNT(*) WHEN 1 THEN ' item' ELSE ' items' END)
      || COALESCE('. ' || replace((SELECT json_extract(l.value, '$[2]') FROM settings s, json_each(CASE WHEN json_type(s.value) = 'array' THEN s.value ELSE '[]' END) l
        WHERE s.key = 'looks' AND json_extract(l.value, '$[0]') = substr(t.tag, 6)), char(10), ' '), '')
    FROM media_tags t WHERE t.origin = 'look' GROUP BY t.tag ORDER BY COUNT(*) DESC, t.tag`
};
// TEXT:DESCRIPTION, as _describe takes it
const described = ([text, about]) => `${text.replace(/:/g, '\\:')}:${about}`;

// describe(word) gives a fixed word's summary: zsh lists each word with it, ((WORD\:'SUMMARY' ...))
function zshAction(spec, describe = () => null) {
  if (spec.words) {
    const entry = word => {
      const text = describe(String(word));
      const value = String(word).replace(/:/g, '\\:');
      return text ? `${value}\\:${quote(text)}` : value;
    };
    return `((${spec.words.map(entry).join(' ')}))`;
  }
  if (spec.hosts) return '_hosts';
  if (spec.by) return byFunction(spec);
  if (spec.helper) return `_backdrop_${spec.helper}`;
  if (spec.files) return `_files -g '*.${spec.files}(-.)'`;
  return '_directories';
}

// The zsh function completing an operand by the word before it ({ by }), set by withNames
const byFunction = spec => `_backdrop_by_${spec.name}`;

// The specs with each { by } given the name its zsh function goes by
function withNames(specs) {
  return Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, spec.by ? { ...spec, name: key.replace(/\W+/g, '_') } : spec]));
}

// The case pattern of a { by } key against the first two operands: its one word with anything after, or both its words
const byPattern = after => (after.includes(' ') ? quote(after) : `'${after} '*`);

// The zsh functions of a command's { by } operands. The action is looked for by name among the words typed, since a
// switch with its value can stand before it. _arguments offers a later optional operand in an earlier one's place too, so
// each waits until its own place.
function zshByFunctions(command, specs) {
  return command.registeredArguments.flatMap((argument, index) => {
    const spec = argumentSpec(specs, command, argument);
    if (!spec?.by) return [];
    const cases = Object.entries(spec.by).map(([after, each]) => {
      if (!each.words) return `      ${byPattern(after)}) ${zshAction(each)}; return ;;`;
      const values = each.words.map(word => quote(`${String(word).replace(/:/g, '\\:')}:${valueSummary(command, argument.name(), String(word), after) ?? ''}`));
      return `      ${byPattern(after)}) values=(${values.join(' ')}); _describe -t values ${quote(`${after} value`)} values; return ;;`;
    });
    return [`# ${command.name()}'s ${argument.name()}, by the word before it
${byFunction(spec)}() {
  local i
  local -a values
  for (( i = 2; i <= CURRENT - ${index}; i++ )); do
    case "$words[i] $words[i+1]" in
${cases.join('\n')}
    esac
  done
  return 1
}
`];
  });
}

// Sets COMPREPLY for the word being completed ($cur); $first and $second are the command's first operands
function bashAction(spec) {
  if (spec.by) {
    return `case "$first $second" in ${Object.entries(spec.by).map(([after, each]) => `${byPattern(after)}) ${bashAction(each)} ;;`).join(' ')} esac`;
  }
  if (spec.words) return `COMPREPLY=($(compgen -W ${quote(spec.words.join(' '))} -- "$cur"))`;
  if (spec.hosts) return 'COMPREPLY=($(compgen -A hostname -- "$cur"))';
  // Values from the database or the config: never through compgen -W, which runs the quotes and $(...) in them
  if (spec.lines || spec.helper) return `_backdrop_offer _backdrop_${spec.helper}`;
  if (spec.files) return `compopt -o filenames 2>/dev/null; COMPREPLY=($(compgen -d -- "$cur") $(compgen -f -X '!*.${spec.files}' -- "$cur"))`;
  return 'compopt -o filenames 2>/dev/null; COMPREPLY=($(compgen -d -- "$cur"))';
}

// Single-quotes a word for zsh and bash

function quote(text) {
  return `'${String(text).replace(/'/g, "'\\''")}'`;
}

// Escapes text inside an _arguments spec: brackets end the description, colons separate fields
function specText(text) {
  return String(text ?? '').replace(/\\/g, '\\\\').replace(/([[\]:])/g, '\\$1');
}

// Commander's help command, which program.commands does not list
const HELP_SUMMARY = 'Print the help of a command, or of a value a switch or operand takes';

// The --help option Commander adds to every command but does not list in .options
const HELP = { short: '-h', long: '--help', description: 'Print this help', help: true };

export class CompletionCommand {
  constructor(config, database, logger, { sources } = {}) {
    this.config = config;
    this.database = database;
    this.sources = sources ?? new SourceRegistry(config);
  }

  // `backdrop complete-values <kind>`: the scripts' fallback without sqlite3, one value per line
  values(kind, program) {
    if (kind === 'monitors') return this.monitors();
    if (kind === 'monitor-sizes') return this.monitors({ sizes: true });
    if (kind === 'presets') return this.presets();
    if (kind === 'preset-details') return this.presets({ details: true });
    if (kind === 'playlists') return new PlaylistService({ config: this.config, database: this.database }).list().map(item => item.name);
    if (kind === 'conditions') return [...conditionStarts(), ...conditionExamples()].map(([text]) => text);
    // The values with a help page, each with its summary: WORD<TAB>SUMMARY, the summary empty when a switch or
    // operand offers the word without one (the tests)
    if (kind === 'topics') {
      const missing = new Set(literalValues(program).filter(use => !use.summary).map(use => use.word));
      return topicWords(program).map(word => `${word}\t${missing.has(word) ? '' : helpTopic(program, word).summary ?? ''}`);
    }
    const sql = COMPLETION_SQL[kind];
    if (!sql) throw new Error(`Unknown completion values: ${kind} (available: ${[...Object.keys(COMPLETION_SQL), 'monitors', 'monitor-sizes', 'presets', 'preset-details', 'playlists', 'conditions', 'topics'].join(', ')})`);
    return this.database.db.prepare(sql).all().map(row => Object.values(row)[0]);
  }

  // The monitors the running daemon drives, from state.json's monitors only (overlays there have names too)
  // sizes: NAME:WIDTHxHEIGHT, zsh's described form
  monitors({ sizes = false } = {}) {
    try {
      const state = JSON.parse(fs.readFileSync(statePath(this.config.get().paths.runtime), 'utf8'));
      return (state.monitors ?? []).filter(monitor => monitor.name)
        .map(monitor => (sizes ? `${monitor.name}:${monitor.width}x${monitor.height}` : monitor.name));
    } catch {
      return [];
    }
  }

  // The visualizer presets that are listed, built-in and the config's, without the screensaver's own, which no command switches to
  // details: NAME:DESCRIPTION, zsh's described form
  presets({ details = false } = {}) {
    const config = this.config.get();
    const reserved = reservedPresets(config, false);
    const info = presetInfo(config.visualizer ?? {});
    return listedPresets(config.visualizer ?? {}).filter(name => !reserved.includes(name)).map(name => {
      const { description, summary } = info[name];
      const text = (description ?? summary ?? '').replace(/\s+/g, ' ');
      return details ? `${name.replace(/:/g, '\\:')}${text ? `:${text}` : ''}` : name;
    });
  }

  // What `backdrop help` takes, each with its summary: the commands first, then the values with a help page of their own
  helpTopics(program) {
    const commands = program.commands.filter(command => !command._hidden).map(command => [command.name(), command.summary() || command.description()]);
    const names = new Set(commands.map(([name]) => name));
    const words = topicWords(program).filter(word => !names.has(word)).map(word => [word, helpTopic(program, word).summary ?? '']);
    return [...commands, ...words];
  }

  printValues(kind, program) {
    const values = this.values(kind, program);
    if (values.length) process.stdout.write(`${values.join('\n')}\n`);
  }

  generate(shell, program, version) {
    if (!SHELLS.includes(shell)) throw new Error(`Unsupported shell: ${shell} (available: ${SHELLS.join(', ')})`);
    return shell === 'bash' ? this.bash(program, version) : this.zsh(program, version);
  }

  print(shell, program, version) {
    process.stdout.write(this.generate(shell, program, version));
  }

  optionSpecs(command, specs) {
    return [...command.options.filter(option => !option.hidden), HELP].map(option => {
      const names = [option.short, option.long].filter(Boolean);
      const exclusive = option.help ? '(- *)' : names.length > 1 ? `(${names.join(' ')})` : '';
      const repeat = option.variadic ? '*' : '';
      let flags = names.length > 1 ? `{${names.join(',')}}` : names[0];
      let value = '';
      if (option.required || option.optional) {
        // --monitor=VALUE in one word as well as --monitor VALUE (_arguments' NAME= form); a short switch only apart
        const long = option.long ? `${option.long}=` : null;
        flags = option.short && long ? `{${option.short},${long}}` : long ?? option.short;
        const name = /[<[]([^>\]]+?)(\.\.\.)?[>\]]/.exec(option.flags)?.[1] ?? 'value';
        const spec = optionSpec(specs, command, option);
        const action = spec ? zshAction(spec, word => valueSummary(command, option.long, word)) : ' ';
        value = `${option.optional ? '::' : ':'}${specText(name)}:${action}`;
      }
      const rest = `[${specText(option.description)}]${value}`;
      // Brace expansion has to stay outside the quotes so zsh expands it into one spec per flag
      return names.length > 1 ? `${quote(`${repeat}${exclusive}`)}${flags}${quote(rest)}` : quote(`${repeat}${exclusive}${flags}${rest}`);
    });
  }

  argumentSpecs(command, specs) {
    return command.registeredArguments.map(argument => {
      const spec = argumentSpec(specs, command, argument);
      const action = spec ? zshAction(spec, word => valueSummary(command, argument.name(), word)) : ' ';
      const prefix = argument.variadic ? '*' : '';
      const colons = argument.required || argument.variadic ? ':' : '::';
      return quote(`${prefix}${colons}${specText(argument.name())}:${action}`);
    });
  }

  zsh(program, version) {
    const specs = withNames(valueSpecs(this.sources.names()));
    const commands = program.commands.filter(command => !command._hidden);
    const describe = [...commands.map(command => [command.name(), command.summary() || command.description()]), ['help', HELP_SUMMARY]]
      .map(([name, summary]) => `    ${quote(`${name.replace(/:/g, '\\:')}:${summary}`)}`);
    const topics = this.helpTopics(program).map(([word, summary]) => `    ${quote(`${word.replace(/:/g, '\\:')}${summary ? `:${summary}` : ''}`)}`);
    const cases = commands.map(command => {
      const lines = [...this.optionSpecs(command, specs), ...this.argumentSpecs(command, specs)];
      return `        ${command.name()})\n          _arguments -s \\\n            ${lines.join(' \\\n            ')}\n          ;;`;
    });
    const state = statePath(this.config.get().paths.runtime);
    const { database } = this.config.get().paths;

    return `#compdef backdrop
# zsh completion for backdrop ${version}, generated by \`backdrop completion zsh\`.
# Regenerate after upgrading backdrop. Install with either of:
#   backdrop completion zsh > "\${fpath[1]}/_backdrop"     (then restart zsh)
#   source <(backdrop completion zsh)                      (in ~/.zshrc, after compinit)

# Monitors the running daemon drives, else the active X monitors, each NAME:WIDTHxHEIGHT
_backdrop_monitors() {
  local state=${quote(state)}
  local -a monitors
  if [[ -r $state ]]; then
    # Only the monitors' names: overlays and others in the state have names too
    if (( \${+commands[jq]} )); then
      monitors=(\${(f)"$(jq -r '.monitors[]? | select(.name) | "\\(.name):\\(.width)x\\(.height)"' $state 2>/dev/null)"})
    else
      monitors=(\${(f)"$(backdrop complete-values monitor-sizes 2>/dev/null)"})
    fi
  fi
  if (( ! \${#monitors} )) && (( \${+commands[xrandr]} )); then
    monitors=(\${(f)"$(xrandr --current 2>/dev/null | awk '/connected/ && match($0, /[0-9]+x[0-9]+[+]/) { print $1 ":" substr($0, RSTART, RLENGTH - 1) }')"})
  fi
  _describe -t monitors monitor monitors
}

# WIDTHxHEIGHT of the active X monitors, each described by the monitors that size
_backdrop_resolutions() {
  local -a sizes
  if (( \${+commands[xrandr]} )); then
    sizes=(\${(f)"$(xrandr --current 2>/dev/null | awk '/connected/ && match($0, /[0-9]+x[0-9]+[+]/) { size = substr($0, RSTART, RLENGTH - 1); names[size] = (size in names ? names[size] ", " : "") $1 } END { for (size in names) print size ":" names[size] }')"})
  fi
  _describe -t resolutions 'resolution (WIDTHxHEIGHT)' sizes
}

# Saved search queries, library tags or named looks (_backdrop_library_values queries|tags|looks), from the database
_backdrop_library_values() {
  local database=${quote(database)}
  local -A sql=(queries ${quote(COMPLETION_SQL['query-counts'])} tags ${quote(COMPLETION_SQL['tag-counts'])} looks ${quote(COMPLETION_SQL['look-counts'])})
  if (( \${+commands[sqlite3]} )); then
    [[ -r $database ]] && sqlite3 -readonly -batch -noheader -cmd '.timeout 500' $database "$sql[$1]" 2>/dev/null
  elif (( \${+commands[backdrop]} )); then
    local -A kinds=(queries query-counts tags tag-counts looks look-counts)
    backdrop complete-values $kinds[$1] 2>/dev/null
  fi
}

# Each with how many results or items it has
_backdrop_queries() {
  local -a queries=(\${(f)"$(_backdrop_library_values queries)"})
  _describe -t queries 'saved search query' queries
}

# The visualizer presets, each with its description
_backdrop_presets() {
  local -a presets=(\${(f)"$(backdrop complete-values preset-details 2>/dev/null)"})
  _describe -t presets 'visualizer preset' presets
}

_backdrop_playlists() {
  local -a playlists=(\${(f)"$(backdrop complete-values playlists 2>/dev/null)"})
  compadd -X 'saved playlist' -a playlists
}

# Measures to compare (brightness<0.3) and colors (dark blue>30%), the number left to type, then whole conditions
_backdrop_conditions() {
  local ret=1
  local -a conditions=(
${conditionStarts().map(row => `    ${quote(described(row))}`).join('\n')}
  )
  local -a examples=(
${conditionExamples().map(row => `    ${quote(described(row))}`).join('\n')}
  )
  _describe -t conditions condition conditions -S '' && ret=0
  _describe -t condition-examples 'example condition' examples && ret=0
  return ret
}

_backdrop_tags() {
  local ret=1
  local -a looks=(\${(f)"$(_backdrop_library_values looks)"}) tags=(\${(f)"$(_backdrop_library_values tags)"})
  _describe -t looks 'named look' looks && ret=0
  _describe -t tags tag tags && ret=0
  return ret
}

${commands.flatMap(command => zshByFunctions(command, specs)).join('\n')}
# What backdrop help takes: a command, or a value with a page of its own
_backdrop_help_topics() {
  local -a topics=(
${topics.join('\n')}
  )
  _describe -t topics 'help topic' topics
}

_backdrop_commands() {
  local -a backdrop_commands=(
${describe.join('\n')}
  )
  _describe -t commands 'backdrop command' backdrop_commands
}

_backdrop() {
  local curcontext="$curcontext" state line expl
  typeset -A opt_args

  _arguments -C \\
    '(- *)'{-V,--version}'[Print the version]' \\
    '(- *)'{-h,--help}'[Print this help, or a command help with backdrop COMMAND --help]' \\
    '1: :_backdrop_commands' \\
    '*:: :->args'

  case $state in
    args)
      curcontext="\${curcontext%:*:*}:backdrop-$words[1]:"
      case $words[1] in
${cases.join('\n')}
        help)
          _arguments '1: :_backdrop_help_topics'
          ;;
      esac
      ;;
  esac
}

if [[ $funcstack[1] == _backdrop ]]; then
  _backdrop "$@"
else
  compdef _backdrop backdrop
fi
`;
  }
  // One function per command; options that take a value complete it after the option, positional
  // arguments complete by position (a variadic argument for every later position)
  bashCommand(command, specs) {
    const options = [...command.options.filter(option => !option.hidden), HELP];
    const words = options.flatMap(option => [option.short, option.long].filter(Boolean));
    const valued = options.filter(option => option.required || option.optional);
    const optionCases = valued.flatMap(option => {
      const spec = optionSpec(specs, command, option);
      const names = [option.short, option.long].filter(Boolean).join('|');
      return [`    ${names}) ${spec ? bashAction(spec) : 'COMPREPLY=()'}; return ;;`];
    });
    const argumentCases = command.registeredArguments.map((argument, index) => {
      const spec = argumentSpec(specs, command, argument);
      const position = argument.variadic ? '*' : String(index + 1);
      return `    ${position}) ${spec ? bashAction(spec) : 'COMPREPLY=()'} ;;`;
    });
    const name = `_backdrop_cmd_${command.name().replace(/[^A-Za-z0-9_]/g, '_')}`;
    return {
      // Options whose next word is their value, so it is not counted as a positional argument
      valued: valued.filter(option => option.required).flatMap(option => [option.short, option.long].filter(Boolean)),
      // Options that take every word up to the next switch (--query A B)
      variadic: valued.filter(option => option.variadic).flatMap(option => [option.short, option.long].filter(Boolean)),
      body: `${name}() {
  local cur=$1 prev=$2 position=$3 first=$4 second=$5
  case $prev in
${optionCases.join('\n') || '    *) ;;'}
  esac
  if [[ $cur == -* ]]; then
    COMPREPLY=($(compgen -W ${quote(words.join(' '))} -- "$cur"))
    return
  fi
  case $position in
${argumentCases.join('\n') || '    *) ;;'}
  esac
}`,
      name
    };
  }

  bash(program, version) {
    const specs = withNames(valueSpecs(this.sources.names()));
    const commands = program.commands.filter(command => !command._hidden);
    const built = commands.map(command => ({ command, ...this.bashCommand(command, specs) }));
    const state = statePath(this.config.get().paths.runtime);
    const { database } = this.config.get().paths;
    const dispatch = built.map(({ command, name, valued, variadic }) =>
      `    ${command.name()}) valued=${quote(` ${valued.join(' ')} `)}; variadic=${quote(` ${variadic.join(' ')} `)}; handler=${name} ;;`);
    const topics = this.helpTopics(program).map(([word]) => word);

    return `# bash completion for backdrop ${version}, generated by \`backdrop completion bash\`.
# Regenerate after upgrading backdrop. Install with either of:
#   backdrop completion bash > ~/.local/share/bash-completion/completions/backdrop
#   source <(backdrop completion bash)                       (in ~/.bashrc)

# Monitors the running daemon drives, else the active X monitors
_backdrop_monitors() {
  local state=${quote(state)} names=
  # Only the monitors' names: overlays and others in the state have names too
  if [[ -r $state ]]; then
    if command -v jq >/dev/null; then
      names=$(jq -r '.monitors[]?.name // empty' "$state" 2>/dev/null)
    else
      names=$(backdrop complete-values monitors 2>/dev/null)
    fi
  fi
  if [[ -z $names ]] && command -v xrandr >/dev/null; then
    names=$(xrandr --current 2>/dev/null | awk '/connected (primary )?[0-9]+x[0-9]+[+]/ { print $1 }')
  fi
  printf '%s\\n' "$names"
}

# WIDTHxHEIGHT of the active X monitors
_backdrop_resolutions() {
  command -v xrandr >/dev/null || return
  xrandr --current 2>/dev/null | awk '/connected/ && match($0, /[0-9]+x[0-9]+[+]/) { print substr($0, RSTART, RLENGTH - 1) }' | sort -u
}

# Saved search queries or library tags (_backdrop_library_values queries|tags), from the database
_backdrop_library_values() {
  local database=${quote(database)} sql
  case $1 in
    queries) sql=${quote(COMPLETION_SQL.queries)} ;;
    tags) sql=${quote(COMPLETION_SQL.tags)} ;;
  esac
  if command -v sqlite3 >/dev/null; then
    [[ -r $database ]] && sqlite3 -readonly -batch -noheader -cmd '.timeout 500' "$database" "$sql" 2>/dev/null
  elif command -v backdrop >/dev/null; then
    backdrop complete-values "$1" 2>/dev/null
  fi
}

_backdrop_queries() { _backdrop_library_values queries; }
_backdrop_tags() { _backdrop_library_values tags; }
_backdrop_presets() { backdrop complete-values presets 2>/dev/null; }
_backdrop_playlists() { backdrop complete-values playlists 2>/dev/null; }
_backdrop_conditions() { backdrop complete-values conditions 2>/dev/null; }

${built.map(({ body }) => body).join('\n\n')}

_backdrop_cmd_help() {
  local cur=$1 position=$3
  (( position == 1 )) && COMPREPLY=($(compgen -W ${quote(topics.join(' '))} -- "$cur"))
}

# Offers the lines of a helper function that start with the word being completed, quoted for the command line, without
# the part bash has split off at a colon and keeps (cut, set by _backdrop)
_backdrop_offer() {
  local line typed=\${cur//\\\\/}
  COMPREPLY=()
  while IFS= read -r line; do
    [[ -n $line && $line == "$typed"* ]] && COMPREPLY+=("$(printf '%q' "\${line#"$cut"}")")
  done < <("$1")
}

_backdrop() {
  # bash splits look:dark at its colon too (COMP_WORDBREAKS): put such words together again
  local -a words=()
  local n text typed=\${COMP_LINE:0:\${COMP_POINT:-0}} at=0 joins= cut=
  for ((n = 0; n < \${#COMP_WORDS[@]}; n++)); do
    text=\${COMP_WORDS[n]}
    # Not over a space: an empty last word joins only right after the colon
    [[ -z $text && $typed == *[[:space:]] ]] && joins=
    if ((n > 1)) && [[ -n $joins || $text == : ]]; then
      words[\${#words[@]}-1]+=$text
    else
      words+=("$text")
    fi
    [[ $text == : ]] && joins=1 || joins=
    ((n == COMP_CWORD)) && at=$((\${#words[@]} - 1))
  done
  local cur=\${words[at]} prev=\${words[at-1]}
  [[ $cur != "\${COMP_WORDS[COMP_CWORD]}" || $cur == : ]] && cut=\${cur%"\${cur##*:}"}
  # bash splits --monitor=DP-1 at the = (COMP_WORDBREAKS): the value's switch is the word before the =
  if [[ $cur == = ]]; then
    cur= prev=\${words[at-1]}
  elif [[ $prev == = ]]; then
    prev=\${words[at-2]}
  fi
  local i command= start=0
  for ((i = 1; i < at; i++)); do
    if [[ \${words[i]} != -* ]]; then
      command=\${words[i]}
      start=$i
      break
    fi
  done
  if [[ -z $command ]]; then
    COMPREPLY=($(compgen -W ${quote(['-h', '--help', '-V', '--version', ...commands.map(command => command.name()), 'help'].join(' '))} -- "$cur"))
    return
  fi

  local valued= variadic= handler=
  case $command in
${dispatch.join('\n')}
    help) handler=_backdrop_cmd_help ;;
    *) return ;;
  esac

  # Position of the word being completed among the command's arguments, skipping options and their values: a value
  # after = (split off by bash), the word after a valued switch, and every word up to the next switch after a variadic
  # one, whose values the word being completed continues (prev then names that switch)
  local position=1 word taking= first= second=
  for ((i = start + 1; i < at; i++)); do
    word=\${words[i]}
    if [[ $word == = ]]; then
      ((i++))
    elif [[ $word == -* ]]; then
      taking=
      [[ \${words[i+1]} == = ]] && continue
      if [[ $variadic == *" $word "* ]]; then
        taking=$word
        ((i++))
      elif [[ $valued == *" $word "* ]]; then
        ((i++))
      fi
    elif [[ -z $taking ]]; then
      ((position == 1)) && first=$word
      ((position == 2)) && second=$word
      ((position++))
    fi
  done
  [[ -n $taking && $cur != -* ]] && prev=$taking
  "$handler" "$cur" "$prev" "$position" "$first" "$second"
}

complete -F _backdrop backdrop
`;
  }
}
