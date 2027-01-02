// Whether a shell command only looks: for the agents that list folders and
// search in files with their shell, having no tool for it (Antigravity), in a
// run that may not change anything. What is not surely read is refused, so the
// list is short, and a shell's own constructs (substitutions, redirections,
// groups, jobs) are never taken. POSIX shells only.

/** What a refused agent is told it may run. */
export const LOOKING_HINT =
  'Simple commands that only read are allowed (ls, cat, head, tail, sed -n 1,50p, grep, rg, find, wc, sort, stat, du), also joined by pipes, && or ;, without redirections, variables or substitutions.';

/** `glob`: an unquoted wildcard, which may become the name of any file. */
type Word = { text: string; glob: boolean };

/** These cannot write nor start a program, whatever their arguments. */
const PLAIN = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'stat', 'du', 'grep', 'egrep', 'fgrep', 'cut', 'tr', 'nl',
  'basename', 'dirname', 'realpath', 'readlink', 'pwd', 'echo', 'cd', 'true',
]);

/** These can, with the options refused here. */
const CAREFUL: Record<string, (args: string[]) => boolean> = {
  find: (args) => !args.some((a) => /^-(exec|ok|delete|fprint|fls)/.test(a)),
  rg: (args) => !args.some((a) => /^--(pre|hostname)/.test(a)),
  sort: (args) => !args.some((a) => /^-[^-]*o/.test(a) || /^--(o|c)/.test(a)),
  // Its scripts can write and run: only the printing of some lines.
  sed: ([n, script, ...files]) =>
    n === '-n' && /^(\d+|\$)(,(\d+|\$))?p$/.test(script ?? '') && !files.some((f) => f.startsWith('-')),
};

/** The simple commands of a line, or null when there is anything else in it. */
function simpleCommands(line: string): Word[][] | null {
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(line)) return null;
  const commands: Word[][] = [[]];
  let word: Word | null = null;
  const add = (text: string) => {
    word ??= { text: '', glob: false };
    word.text += text;
  };
  const endWord = () => {
    if (word) commands[commands.length - 1]!.push(word);
    word = null;
  };
  for (let i = 0; i < line.length; ) {
    const c = line[i]!;
    const rest = line.slice(i);
    if (c === ' ' || c === '\t') {
      endWord();
      i++;
    } else if (!word && /^2>(\/dev\/null|&1)(?=[\s|;]|$)/.test(rest)) {
      i += rest.startsWith('2>&1') ? 4 : 11;
    } else if (c === '|' || c === ';' || rest.startsWith('&&')) {
      endWord();
      commands.push([]);
      i += rest.startsWith('&&') || rest.startsWith('||') ? 2 : 1;
    } else if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0 || line[end - 1] === '\\') return null;
      add(line.slice(i + 1, end));
      i = end + 1;
    } else if (c === '"') {
      add('');
      for (i++; line[i] !== '"'; i++) {
        const [d, next] = [line[i], line[i + 1]];
        if (d === undefined || d === '`' || d === '!') return null;
        if (d === '$' && next !== '"') return null;
        if (d === '\\' && (next === undefined || '"$`\\'.includes(next))) return null;
        add(d);
      }
      i++;
    } else if (c === '\\') {
      const next = line[i + 1];
      if (!next || /[\w\s]/.test(next)) return null;
      add(next);
      i += 2;
    } else if ('$`<>&(){}!#'.includes(c)) {
      return null;
    } else {
      add(c);
      if ('*?['.includes(c)) word!.glob = true;
      i++;
    }
  }
  endWord();
  return commands;
}

export function looksOnly(line: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return false;
  const commands = simpleCommands(line);
  return !!commands?.every(([name, ...args]) => {
    if (!name || name.glob) return false;
    if (PLAIN.has(name.text)) return true;
    const safe = Object.hasOwn(CAREFUL, name.text) && CAREFUL[name.text];
    // A wildcard at the start may become a file named like an option.
    return !!safe && !args.some((a) => a.glob && /^[-*?[]/.test(a.text)) && safe(args.map((a) => a.text));
  });
}

/** The line a shell call is about to run, when it says it in a known way. */
export function commandLineOf(rawInput: unknown): string | undefined {
  if (typeof rawInput !== 'object' || rawInput === null) return undefined;
  const { CommandLine, command } = rawInput as Record<string, unknown>;
  const given = [CommandLine, command].filter((v) => v !== undefined);
  return given.length === 1 && typeof given[0] === 'string' ? given[0] : undefined;
}
