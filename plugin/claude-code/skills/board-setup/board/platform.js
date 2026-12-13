// The one module that knows which system the app runs on. Everything else names a program and
// its arguments (never a shell line of its own making); here they become a process.
// Installed app only. How each system starts a program is the pure startPlan in rules.js.
// Seen working on Linux. macOS takes the same path as Linux; the Windows path is written from
// the desktop API's description and has not been run.
import { app } from './state.js';
import { str, isWin, startPlan, pickProgram } from './rules.js';

const MAX_OUT = 400000; // of a command's output kept, from its end
const programs = new Map(); // Windows: program -> the file `where` found ('' for none)
async function program(cmd) {
  if (!isWin(app.platform)) return '';
  if (!programs.has(cmd)) {
    // `cmd` is one of the app's own program names, never text from the board.
    const r = await app.desktop.childProcess.exec(`where ${cmd}`).catch(() => null);
    programs.set(cmd, r && r.code === 0 ? pickProgram(r.stdout) : '');
  }
  return programs.get(cmd);
}

// Starts a program in `cwd`; resolves to its process (the desktop API's ChildProcess).
export async function start(cmd, args, cwd) {
  const plan = startPlan(app.platform, cmd, args, await program(cmd));
  return app.desktop.childProcess.spawn(plan.command, plan.args, { ...plan.options, ...(cwd ? { cwd } : {}) });
}

// Waits for a process: { code, output }, `code` null when the timeout ended it.
function finished(proc, timeout) {
  return new Promise((done) => {
    let out = '';
    let err = '';
    let over = false;
    const end = (code) => { if (over) return; over = true; clearTimeout(timer); done({ code, output: `${out}${err}` }); };
    const timer = timeout ? setTimeout(() => { proc.kill().catch(() => {}); end(null); }, timeout) : null;
    proc.stdout.on('data', (chunk) => { out = (out + chunk).slice(-MAX_OUT); });
    proc.stderr.on('data', (chunk) => { err = (err + chunk).slice(-MAX_OUT); });
    proc.on('error', (e) => { err += String((e && e.message) || e); end(1); });
    proc.on('close', (code) => end(code === null ? 1 : code));
    // `exit` can come before the last output: give `close` a moment, then settle anyway.
    proc.on('exit', (code) => setTimeout(() => end(code === null ? 1 : code), 200));
    proc.stdin.end().catch(() => {}); // nothing here reads its input
  });
}

// Runs a program to its end. Never throws: one that could not start is a failure with its
// reason as output. `env` are extra variables for it.
// ponytail: `env` is set through the `env` program, so not on Windows, where the two variables
// that use it (git's no-prompt switches) matter less: Git for Windows asks in a window of its own.
export async function run(cmd, args, { cwd, timeout, env } = {}) {
  try {
    const vars = env && !isWin(app.platform) ? Object.entries(env).map(([k, v]) => `${k}=${v}`) : [];
    const [first, ...rest] = vars.length ? ['env', ...vars, cmd, ...args] : [cmd, ...args];
    return await finished(await start(first, rest, cwd), timeout);
  } catch (e) {
    return { code: 1, output: String((e && e.message) || e) };
  }
}

// Runs a program that reads its input: `input` is written to it, then closed. Resolves to
// { code, stdout, stderr }, `code` null when the timeout ended it or the output passed `cap`
// characters. Never throws.
export async function pipe(cmd, args, input, { timeout, cap } = {}) {
  try {
    const proc = await start(cmd, args, '');
    return await new Promise((done) => {
      let stdout = '';
      let stderr = '';
      let over = false;
      const end = (code) => { if (over) return; over = true; clearTimeout(timer); done({ code, stdout, stderr }); };
      const timer = setTimeout(() => { proc.kill().catch(() => {}); end(null); }, timeout || 60000);
      proc.stdout.on('data', (chunk) => { stdout += chunk; if (cap && stdout.length > cap) { proc.kill().catch(() => {}); end(null); } });
      proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
      proc.on('error', (e) => { stderr += String((e && e.message) || e); end(1); });
      proc.on('close', (code) => end(code === null ? 1 : code));
      proc.on('exit', (code) => setTimeout(() => end(code === null ? 1 : code), 200));
      proc.stdin.write(input).then(() => proc.stdin.end()).catch(() => {});
    });
  } catch (e) {
    return { code: 1, stdout: '', stderr: String((e && e.message) || e) };
  }
}

// Runs a line the owner wrote (a bootstrap or teardown command) in the system's own shell: a
// login bash, or cmd.exe on Windows. Never throws.
export async function shellLine(line, cwd, timeout) {
  try {
    if (!isWin(app.platform)) return await finished(app.desktop.childProcess.spawn('bash', ['-lc', line], cwd ? { cwd } : {}), timeout);
    const r = await app.desktop.childProcess.exec(line, { cwd, timeout });
    return { code: r.signal ? null : r.code, output: `${str(r.stdout)}${str(r.stderr)}` };
  } catch (e) {
    return { code: 1, output: String((e && e.message) || e) };
  }
}

// Whether a program is installed. It is looked up, never run.
export async function installed(cmd) {
  if (isWin(app.platform)) return !!(await program(cmd));
  try { return (await finished(app.desktop.childProcess.spawn('bash', ['-lc', 'command -v "$0" >/dev/null', cmd]), 10000)).code === 0; }
  catch { return false; }
}

// Hands a link the app's own window refuses (claude://) to the system. `link` is the app's own.
export async function openLink(link) {
  if (isWin(app.platform)) return (await shellLine(`start "" "${link}"`, '', 10000)).code === 0;
  if (app.platform === 'darwin') return (await run('open', [link], { timeout: 10000 })).code === 0;
  // On Linux the launcher runs in a session of its own and the shell waits a little: a process
  // this app started dies with it, and the link must first reach the running Claude.
  return (await shellLine(`setsid -f xdg-open '${link}' >/dev/null 2>&1; sleep 3`, '', 15000)).code === 0;
}
