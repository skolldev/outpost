/**
 * Capture the Outpost TUI as coloured text for the terminal section. The real
 * program runs in a pseudo-terminal against a running, seeded Outpost, and each
 * screen is saved as the characters and colours a terminal would show.
 *
 * Prerequisites, in the repo root:
 *
 *   docker compose up -d
 *   python3 demo/seed/seed.py --live    # leave it running while capturing
 *   cd tui && pnpm install && pnpm build
 *
 * Then:  pnpm capture:tui
 *
 * It creates an API Token for the capture and deletes it afterwards. The Issue
 * it resolves is put back with the TUI's own undo.
 */
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "@lydell/node-pty";
import xterm from "@xterm/headless";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "src/assets/tui");
const TUI = join(ROOT, "../tui/dist/cli.js");

const BASE = process.env.OUTPOST_URL ?? "http://localhost:8080";
const EMAIL = process.env.OUTPOST_EMAIL ?? "admin@local";
const PASSWORD = process.env.OUTPOST_PASSWORD ?? "change-me";

/** The address shown in the frames. A local proxy sends it to BASE. */
const SHOWN_AS = "http://outpost.example.com";

/** The symbolicated storefront Issue, the same one the screenshots use. */
const ISSUE_TITLE = "reading 'variants'";

const SIZES = [
  { name: "wide", cols: 108, rows: 24 },
  { name: "narrow", cols: 48, rows: 24 },
];

const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "gray"];

async function api(path, { cookie, ...init } = {}) {
  const answer = await fetch(`${BASE}/api/internal${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
  });
  if (!answer.ok) throw new Error(`${path} answered ${answer.status}: ${await answer.text()}`);
  return answer;
}

async function signIn() {
  const answer = await api("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  return answer.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

async function createToken(cookie) {
  const answer = await api("/tokens", {
    cookie,
    method: "POST",
    body: JSON.stringify({
      name: "TUI capture",
      scopes: ["telemetry:read", "issues:write"],
      personal: true,
      expires_in_days: 7,
    }),
  });
  return answer.json();
}

/** Forwards whatever host it is asked for to BASE. */
async function startProxy() {
  const { hostname, port } = new URL(BASE);
  const proxy = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url, SHOWN_AS);
    const forwarded = request(
      {
        hostname,
        port,
        path: url.pathname + url.search,
        method: incoming.method,
        headers: incoming.headers,
      },
      (answer) => {
        outgoing.writeHead(answer.statusCode, answer.headers);
        answer.pipe(outgoing);
      },
    );
    forwarded.on("error", () => outgoing.destroy());
    outgoing.on("close", () => forwarded.destroy());
    incoming.pipe(forwarded);
  });
  proxy.on("connect", (_, client, head) => {
    const server = connect(Number(port), hostname, () => {
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      server.write(head);
      server.pipe(client).pipe(server);
    });
    server.on("error", () => client.destroy());
    client.on("error", () => server.destroy());
  });
  await new Promise((listening) => proxy.listen(0, "127.0.0.1", listening));
  return proxy;
}

class Screen {
  constructor({ cols, rows }, env, cwd) {
    this.terminal = new xterm.Terminal({ cols, rows, allowProposedApi: true });
    this.program = spawn(process.execPath, [TUI], { name: "xterm-256color", cols, rows, env, cwd });
    this.program.onData((data) => this.terminal.write(data));
  }

  press(keys) {
    this.program.write(keys);
  }

  /** One array of styled runs per line, without the empty lines at the end. */
  lines() {
    const { active } = this.terminal.buffer;
    const lines = [];
    for (let y = 0; y < this.terminal.rows; y++) {
      const line = active.getLine(active.viewportY + y);
      const runs = [];
      for (let x = 0; x < this.terminal.cols; x++) {
        const cell = line.getCell(x);
        if (cell.getWidth() === 0) continue;
        const style = {
          ...(cell.isFgPalette() ? { color: COLORS[cell.getFgColor()] } : {}),
          ...(cell.isBold() ? { bold: true } : {}),
          ...(cell.isInverse() ? { inverse: true } : {}),
        };
        const last = runs.at(-1);
        const text = cell.getChars() || " ";
        if (last && sameStyle(last, style)) last.text += text;
        else runs.push({ text, ...style });
      }
      const end = runs.at(-1);
      if (end && !end.inverse) end.text = end.text.trimEnd();
      lines.push(runs.filter(({ text }) => text));
    }
    while (lines.at(-1)?.length === 0) lines.pop();
    return lines;
  }

  text() {
    return this.lines()
      .map((runs) => runs.map(({ text }) => text).join(""))
      .join("\n");
  }

  selected() {
    return (
      this.text()
        .split("\n")
        .find((line) => line.startsWith("›")) ?? ""
    );
  }

  async until(what, isShown) {
    const deadline = Date.now() + 20_000;
    while (!isShown()) {
      if (Date.now() > deadline) throw new Error(`Never saw ${what}:\n${this.text()}`);
      await pause(50);
    }
    await pause(400);
  }

  async untilText(text) {
    await this.until(text, () => this.text().replace(/\s+/g, " ").includes(text));
  }
}

function sameStyle(run, style) {
  return ["color", "bold", "inverse"].every((key) => run[key] === style[key]);
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Walks one triage session and returns a frame per tab of the section. */
async function capture(size, env, cwd, issuePosition) {
  const screen = new Screen(size, env, cwd);
  const frames = {};
  try {
    await screen.untilText("Enter peeks");
    await screen.until("the log tail", () => /Log Records .* live/.test(screen.text()));
    for (let i = 0; i < issuePosition; i++) {
      screen.press("j");
      await pause(60);
    }
    await pause(400);
    frames.watch = screen.lines();

    screen.press("\t");
    await pause(300);
    screen.press("z");
    await screen.until("Log Records alone", () => !screen.text().includes("Enter peeks"));
    screen.press("l");
    await screen.untilText("info and above");
    await screen.until("the log tail", () => screen.selected().includes(":"));
    await pause(4000);
    frames.logs = screen.lines();
    screen.press("z");
    await pause(300);
    screen.press("\t");
    await screen.untilText("Enter peeks");

    screen.press("\r");
    await screen.untilText("In-app frames");
    frames.peek = screen.lines();

    screen.press("r");
    await screen.untilText("u undoes");
    frames.resolve = screen.lines();
    screen.press("u");
    await pause(1500);
  } finally {
    screen.press("q");
    await pause(300);
    screen.program.kill();
  }
  return frames;
}

async function positionOf(title, token) {
  const answer = await fetch(`${BASE}/api/tui/issues?status=unresolved`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const { issues } = await answer.json();
  const position = issues.findIndex((issue) => issue.title.includes(title));
  if (position < 0) throw new Error(`No unresolved Issue contains: ${title}`);
  return position;
}

const cookie = await signIn();
const { id, token } = await createToken(cookie);
const proxy = await startProxy();
const home = await mkdtemp(join(tmpdir(), "outpost-tui-capture-"));
try {
  await mkdir(OUT, { recursive: true });
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_CONFIG_HOME: home,
    TERM: "xterm-256color",
    LANG: "en_US.UTF-8",
    OUTPOST_URL: SHOWN_AS,
    OUTPOST_TOKEN: token,
    HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`,
  };
  for (const size of SIZES) {
    const frames = await capture(size, env, home, await positionOf(ISSUE_TITLE, token));
    const file = join(OUT, `${size.name}.json`);
    await writeFile(file, `${JSON.stringify({ cols: size.cols, rows: size.rows, frames })}\n`);
    console.log(`  ✓ ${size.name}.json`);
    if (process.env.SHOW) {
      for (const [name, lines] of Object.entries(frames)) {
        console.log(`\n── ${name}`);
        console.log(lines.map((runs) => runs.map(({ text }) => text).join("")).join("\n"));
      }
    }
  }
} finally {
  await api(`/tokens/${id}`, { cookie, method: "DELETE" });
  proxy.closeAllConnections();
  proxy.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
