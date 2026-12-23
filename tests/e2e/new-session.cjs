// Run the built app with a disposable home, database, hook config and PTY broker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

async function run() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-'));
  try {
    fs.writeFileSync(path.join(home, 'claude'), '#!/bin/sh\necho MCODE_TEST_READY\nexec /bin/cat\n', { mode: 0o755 });
    const child = spawn(require('electron'), [__filename, home], {
      stdio: 'inherit',
      env: {
        HOME: home, PATH: home + path.delimiter + process.env.PATH,
        SHELL: '/bin/sh', MCODE_MCP_PORT: '0', TMPDIR: home,
        ...Object.fromEntries(['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'].filter(k => process.env[k]).map(k => [k, process.env[k]])),
      },
      timeout: 50000,
    });
    await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (code, signal) => code === 0 ? resolve() : reject(Error('Electron exited ' + (signal || code))));
    });
  } finally {
    const socket = path.join(home, '.mcode-dev', 'broker.sock');
    if (fs.existsSync(socket)) {
      await new Promise(resolve => {
        const client = net.connect(socket, () => client.write('{"id":"end","method":"broker.shutdown","params":{}}\n'));
        client.on('error', resolve).on('close', resolve).on('data', () => {});
        client.setTimeout(3000, () => client.destroy());
      });
    }
    fs.rmSync(home, { recursive: true, force: true });
  }
}

async function testWindow(win, home) {
  const wc = win.webContents;
  const log = () => fs.readFileSync(path.join(home, 'main.log'), 'utf8');
  const events = () => [...log().matchAll(/\[session-launch\] ([a-z-]+)/g)].map(match => match[1]);
  const evaluate = code => wc.executeJavaScript(code);
  async function until(code) {
    for (let i = 0; i < 100; i++) {
      const value = await evaluate(code);
      if (value) return value;
      await delay(50);
    }
    throw Error('Timed out waiting for ' + code + '\n' + await evaluate('document.body.innerText.slice(-500)'));
  }
  async function click(selector) {
    const point = await until(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el || el.disabled) return null;
      const r = el.getBoundingClientRect();
      const x = Math.round(r.x + r.width/2), y = Math.round(r.y + r.height/2);
      return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
    })()`);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
      wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
    }
  }
  const count = () => evaluate('window.mcode.sessions.list().then(rows => rows.length)');
  const directory = 'input[placeholder="/path/to/project"]';
  const open = async () => {
    await click('[data-testid="titlebar-new-session"]');
    await until(`document.activeElement?.matches('${directory}')`);
    assert.equal(await evaluate('document.querySelector("#new-session-agent").value'), 'claude');
  };
  const visible = id => `document.querySelector('[data-session-id="${id}"] .xterm')?.getBoundingClientRect().height > 0`;
  await click('[data-testid="view-switch-board"]');
  await until('document.querySelector("[data-testid=view-switch-board][aria-pressed=true]")');
  assert.equal(await count(), 0);
  await open();
  await wc.insertText(home);
  await wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await until('!document.querySelector("[role=dialog]")');
  assert.equal(await count(), 0);
  await open();
  await click('[role=dialog] button[type=button]:not(fieldset button)');
  await until('!document.querySelector("[role=dialog]")');
  assert.equal(await count(), 0);
  for (const [index, scenario] of ['board', 'project board', 'expanded', 'expanded recovery', 'Return'].entries()) {
    if (index === 1) {
      await click('[data-testid="tile-actions"] button');
      await until('document.querySelector("select option[title]")');
      await evaluate(`(() => {
        const select = document.querySelector('select option[title]').parentElement;
        select.value = select.querySelector('option[title]').value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    }
    await open();
    if (index) await until('document.querySelector("[data-testid=new-session-defaults-source]")');
    if (!index) await wc.insertText(home);
    assert.equal(await evaluate(`document.querySelector('${directory}').value`), home);
    // Hide the new terminal to force the recovery path without changing app code.
    const css = index === 3 ? await wc.insertCSS('.xterm { display: none !important }') : null;
    if (scenario === 'Return') {
      for (const type of ['keyDown', 'char', 'keyUp']) {
        wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
      }
    } else {
      await click('[role=dialog] button[type=submit]');
    }
    await until('!document.querySelector("[role=dialog]")');
    assert.equal(await count(), index + 1);
    const id = await evaluate('window.mcode.sessions.list().then(rows => rows.sort((a,b) => b.startedAt.localeCompare(a.startedAt))[0].sessionId)');
    await until(`window.mcode.pty.getReplayData('${id}').then(data => data.includes("MCODE_TEST_READY"))`);
    if (css) {
      await until('document.body.innerText.includes("Open session")');
      await click('[data-testid="tile-actions"] button');
      await until('document.querySelector("[data-kanban-board]")');
      await wc.removeInsertedCSS(css);
      await click('[role=alert] button');
      await until('!document.body.innerText.includes("Terminal isn’t visible")');
      assert.equal(await count(), index + 1);
    }
    await until(visible(id));
    await until(`document.querySelector('[data-session-id="${id}"][data-focused=true] .xterm') !== null`);
    if (index === 0) {
      // Give the first session a project, then create from the filtered board.
      await evaluate(`window.mcode.sessions.setProject('${id}', ${JSON.stringify(home)})`);
    }
    await until(`document.activeElement?.closest('[data-session-id="${id}"]') != null`);
    for (let i = 0; i < 60 && !log().includes(`terminal-visible { sessionId: '${id}'`); i++) await delay(50);
    assert.ok(log().includes(`terminal-visible { sessionId: '${id}'`));
    console.log('PASS', scenario, id);
  }
  assert.deepEqual(events().filter(event => event !== 'opened'), [
    'dismiss', 'cancel',
    ...['create-click', 'create-click', 'create-click', 'create-click', 'keyboard-activate'].flatMap((event, i) =>
      [event, 'submit', 'backend-created', 'created', ...(i === 3 ? ['terminal-missing', 'reopen'] : []), 'terminal-visible']),
  ]);
  console.log('PASS session launch diagnostics');
}

if (!process.versions.electron) {
  run().catch(error => { console.error(error); process.exitCode = 1; });
} else {
  const { app } = require('electron');
  const home = process.argv[2];
  assert.equal(os.homedir(), home);
  assert.ok(path.basename(home).startsWith('mc-'));
  for (const name of ['home', 'appData', 'userData', 'sessionData', 'logs']) app.setPath(name, home);
  app.once('browser-window-created', (_, win) => {
    win.webContents.once('did-finish-load', () => {
      testWindow(win, home).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
    });
  });
  require('electron-log/main').transports.file.resolvePathFn = () => path.join(home, 'main.log');
  require('../../out/main/index.js');
}
