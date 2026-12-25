// src/ui.js — terminal preflight UI: 5-line Unicode half-block OPENBRIDGE
// wordmark, OpenCode → Claude Code gradient bridge, shimmer + spinner
// animations and a structured summary panel. Zero external dependencies.
//
// Windows Terminal safety: the shimmer never uses absolute cursor save/restore
// (ESC[s / ESC[u) because ConPTY stores absolute viewport rows there, which
// duplicates frames when the terminal scrolls. Instead the N banner lines are
// printed once, then every frame moves up relatively with ESC[<N>A and clears
// each line with ESC[2K before rewriting it.
//
// Safety: animations and colors are disabled automatically when stderr is not
// a TTY (pipes, CI, JSON consumers), when NO_COLOR / OPENBRIDGE_NO_UI is set,
// or when the caller opts out (claude -p / --print / --output-format). In that
// mode every step degrades to one plain `[openbridge]` stderr line so stdout
// and structured output are never corrupted.

import { VERSION } from './version.js';
import {
  ANSI,
  ARCH_ROWS,
  BANNER_ANIMATION_MS,
  BANNER_REVEAL_MS,
  BANNER_SUBTITLE,
  BANNER_TAGLINE,
  BANNER_WIDTH,
  BRIDGE_ARCH_ROWS,
  BRIDGE_BAR,
  COMPACT_MIN_COLUMNS,
  LOGO_COLORS,
  LOGO_ROWS,
  UI_VERSION,
  WORDMARK_ROWS,
  WORDMARK_WIDTH,
  animateBanner,
  banner,
  buildWordmarkRows,
  isCI,
  isColorDisabled,
  layoutFor,
  metadataLine,
  renderBanner,
  visibleWidth,
} from './banner.js';

export {
  ANSI,
  ARCH_ROWS,
  BANNER_ANIMATION_MS,
  BANNER_REVEAL_MS,
  BANNER_SUBTITLE,
  BANNER_TAGLINE,
  BANNER_WIDTH,
  BRIDGE_ARCH_ROWS,
  BRIDGE_BAR,
  COMPACT_MIN_COLUMNS,
  LOGO_COLORS,
  LOGO_ROWS,
  UI_VERSION,
  WORDMARK_ROWS,
  WORDMARK_WIDTH,
  animateBanner,
  banner,
  buildWordmarkRows,
  isCI,
  isColorDisabled,
  layoutFor,
  metadataLine,
  renderBanner,
  visibleWidth,
};

/** Braille spinner frames (10-step smooth rotation). */
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/** OpenCode → Claude Code dual-theme palette. */
export const THEME = {
  opencodeMint: [16, 185, 129], // #10B981
  opencodeCyan: [56, 189, 248], // #38BDF8
  bridgeSilver: [203, 213, 225], // #CBD5E1
  bridgeSand: [231, 198, 182], // #E7C6B6
  claudePeach: [224, 159, 125], // #E09F7D
  claudeCoral: [217, 119, 87], // #D97757
  shimmerMint: [167, 243, 208], // #A7F3D0
  shimmerSand: [245, 208, 197], // #F5D0C5
  shimmerCoral: [253, 186, 116], // #FDBA74
  errorRed: [248, 113, 113],
  warnAmber: [251, 191, 36],
  white: [255, 255, 255],
};

/** Horizontal gradient stops: OpenCode mint/cyan → silver-sand → Claude coral. */
export const GRADIENT_STOPS = [
  { at: 0, rgb: THEME.opencodeMint },
  { at: 0.25, rgb: THEME.opencodeCyan },
  { at: 0.48, rgb: THEME.bridgeSilver },
  { at: 0.6, rgb: THEME.bridgeSand },
  { at: 0.8, rgb: THEME.claudePeach },
  { at: 1, rgb: THEME.claudeCoral },
];

/** Shimmer glow colors: bright mint (OpenCode) → coral-peach (Claude). */
export const SHIMMER_STOPS = [
  { at: 0, rgb: THEME.shimmerMint },
  { at: 0.5, rgb: THEME.shimmerSand },
  { at: 1, rgb: THEME.shimmerCoral },
];

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function mixRgb(a, b, t) {
  const k = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function sampleStops(stops, t) {
  const p = clamp01(t);
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (p <= b.at) {
      const span = b.at - a.at || 1;
      return mixRgb(a.rgb, b.rgb, (p - a.at) / span);
    }
  }
  return stops[stops.length - 1].rgb.slice();
}

/** Smooth 24-bit RGB at position t (0..1) along the banner gradient. */
export function gradientRgb(t) {
  return sampleStops(GRADIENT_STOPS, t);
}

/** Shimmer glow color at horizontal position t (0=OpenCode, 1=Claude). */
export function shimmerRgb(t) {
  return sampleStops(SHIMMER_STOPS, t);
}

const PALETTE16 = [
  ['30', '40', [0, 0, 0]],
  ['31', '41', [205, 49, 49]],
  ['32', '42', [13, 188, 121]],
  ['33', '43', [229, 229, 16]],
  ['34', '44', [36, 114, 200]],
  ['35', '45', [188, 63, 188]],
  ['36', '46', [17, 168, 205]],
  ['37', '47', [229, 229, 229]],
  ['90', '100', [102, 102, 102]],
  ['91', '101', [241, 76, 76]],
  ['92', '102', [35, 209, 139]],
  ['93', '103', [245, 245, 67]],
  ['94', '104', [59, 142, 234]],
  ['95', '105', [214, 112, 214]],
  ['96', '106', [41, 184, 219]],
  ['97', '107', [255, 255, 255]],
];

function nearest16(rgb) {
  let best = PALETTE16[0];
  let bestDist = Infinity;
  for (const entry of PALETTE16) {
    const c = entry[2];
    const d = (rgb[0] - c[0]) ** 2 + (rgb[1] - c[1]) ** 2 + (rgb[2] - c[2]) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = entry;
    }
  }
  return best;
}

function rgbTo256([r, g, b]) {
  const q = (v) => Math.round((v / 255) * 5);
  const r6 = q(r);
  const g6 = q(g);
  const b6 = q(b);
  const cubeIndex = 16 + 36 * r6 + 6 * g6 + b6;
  const cubeRgb = [r6 * 51, g6 * 51, b6 * 51];
  const cubeDist = (r - cubeRgb[0]) ** 2 + (g - cubeRgb[1]) ** 2 + (b - cubeRgb[2]) ** 2;
  const grayStep = Math.round(((r + g + b) / 3 / 255) * 23);
  const grayVal = 8 + grayStep * 10;
  const grayIndex = 232 + grayStep;
  const grayDist = (r - grayVal) ** 2 + (g - grayVal) ** 2 + (b - grayVal) ** 2;
  return grayDist < cubeDist ? grayIndex : cubeIndex;
}

/** OPENBRIDGE_COLOR_DEPTH aliases mapped to the 4 / 8 / 24 depth scale. */
const COLOR_DEPTH_OVERRIDES = new Map([
  ['4', 4],
  ['16', 4],
  ['8', 8],
  ['256', 8],
  ['24', 24],
  ['24bit', 24],
  ['direct', 24],
  ['truecolor', 24],
  ['true-color', 24],
]);

/** Modern GPU-accelerated terminals that advertise TrueColor by name. */
const TRUECOLOR_TERM_HINTS = [
  'ghostty',
  'kitty',
  'wezterm',
  'alacritty',
  'foot',
  'contour',
  'rio',
  'tabby',
  'hyper',
];

/**
 * Detect supported color depth: 24 (TrueColor), 8 (256-color) or 4 (16-color).
 * OPENBRIDGE_COLOR_DEPTH (4/8/24, plus 16/256/truecolor aliases) wins over
 * terminal sniffing. NO_COLOR / non-TTY gating stays in supportsAnsi(), so an
 * override can never force color into a piped or NO_COLOR stream.
 */
export function detectColorDepth(env = process.env) {
  const override = COLOR_DEPTH_OVERRIDES.get(
    String(env?.OPENBRIDGE_COLOR_DEPTH || '').trim().toLowerCase(),
  );
  if (override) return override;
  const ct = String(env?.COLORTERM || '').toLowerCase();
  if (ct.includes('truecolor') || ct.includes('24bit')) return 24;
  const term = String(env?.TERM || '').toLowerCase();
  if (term.includes('truecolor') || term.includes('24bit') || term.includes('direct')) return 24;
  if (TRUECOLOR_TERM_HINTS.some((hint) => term.includes(hint))) return 24;
  if (
    term.includes('256color') ||
    env?.TERM_PROGRAM === 'iTerm.app' ||
    env?.TERM_PROGRAM === 'vscode'
  ) {
    return 8;
  }
  return 4;
}

export function ansiFg(rgb, depth = 24) {
  if (depth >= 24) return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
  if (depth >= 8) return `\x1b[38;5;${rgbTo256(rgb)}m`;
  return `\x1b[${nearest16(rgb)[0]}m`;
}

export function ansiBg(rgb, depth = 24) {
  if (depth >= 24) return `\x1b[48;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
  if (depth >= 8) return `\x1b[48;5;${rgbTo256(rgb)}m`;
  return `\x1b[${nearest16(rgb)[1]}m`;
}

export function supportsAnsi(stream = process.stderr, env = process.env) {
  if (!stream || !stream.isTTY) return false;
  if (isCI(env)) return false;
  if (isColorDisabled(env)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Provider pills + summary panel
// ---------------------------------------------------------------------------

export function providerStatus(provider = {}) {
  if (provider.routable === false || provider.status === 'unavailable') {
    return { code: 'NO_KEY', text: '✖ NO KEY / UNSUPPORTED', tone: 'red', rgb: THEME.errorRed };
  }
  if (provider.freeLane === true || provider.id === 'opencode' || provider.status === 'free-lane') {
    return { code: 'FREE', text: '◈ FREE LANE', tone: 'cyan', rgb: THEME.opencodeCyan };
  }
  return { code: 'READY', text: '● READY', tone: 'green', rgb: THEME.opencodeMint };
}

function padPlain(text, width) {
  const len = visibleWidth(text);
  return `${text}${' '.repeat(Math.max(0, width - len))}`;
}

const ANSI_SEQUENCE_SOURCE = String.raw`\x1b\[[0-9;?]*[A-Za-z]`;
const ANSI_SEQUENCE_RE = new RegExp(ANSI_SEQUENCE_SOURCE, 'g');
const ANSI_TOKEN_RE = new RegExp(`${ANSI_SEQUENCE_SOURCE}|\\s+|[^\\s\\x1b]+`, 'g');

function stripAnsi(text) {
  return String(text || '').replace(ANSI_SEQUENCE_RE, '');
}

/**
 * ANSI-safe word wrap: breaks colored lines by their VISIBLE width while
 * keeping escape sequences intact. Active SGR styles are reset at each break
 * and re-opened on the continuation line (which is indented like the source).
 */
export function wrapAnsiText(text, max) {
  const value = String(text || '');
  const width = Math.max(1, Math.floor(Number(max) || 1));
  if (visibleWidth(value) <= width) return [value];

  const plain = stripAnsi(value);
  const indent = (/^(\s*)/.exec(plain) || ['', ''])[1];
  const contIndent = `${indent}  `.slice(0, Math.max(0, width - 1));
  const tokens = value.match(ANSI_TOKEN_RE) || [];

  const lines = [];
  let line = '';
  let lineWidth = 0;
  let style = '';
  let pendingSpace = false;
  let hasContent = false;

  const startLine = (first) => {
    line = style + (first ? '' : contIndent);
    lineWidth = first ? 0 : contIndent.length;
    hasContent = false;
    pendingSpace = false;
  };
  const breakLine = () => {
    if (hasContent) lines.push(style ? `${line}\x1b[0m` : line);
    startLine(false);
  };

  startLine(true);
  for (const token of tokens) {
    if (token.startsWith('\x1b[')) {
      line += token;
      if (token === '\x1b[0m' || token === '\x1b[m') style = '';
      else style += token;
      continue;
    }
    if (/^\s+$/.test(token)) {
      if (hasContent) pendingSpace = true;
      else if (!lines.length && lineWidth === 0) {
        // Preserve the first line's leading indentation verbatim.
        line += token;
        lineWidth += token.length;
      }
      continue;
    }
    let rest = token; // visible word, no embedded escapes
    while (rest) {
      const space = pendingSpace && hasContent ? 1 : 0;
      if (hasContent && space + rest.length > width - lineWidth) {
        breakLine();
        continue;
      }
      if (space) {
        line += ' ';
        lineWidth += 1;
        pendingSpace = false;
      }
      const take = Math.min(rest.length, width - lineWidth);
      if (take <= 0) {
        breakLine();
        continue;
      }
      line += rest.slice(0, take);
      lineWidth += take;
      hasContent = true;
      rest = rest.slice(take);
      if (rest) breakLine();
    }
  }
  if (hasContent) lines.push(style ? `${line}\x1b[0m` : line);
  return lines.length ? lines : [value];
}

/** Truncate to a visible width without cutting ANSI escapes in half. */
function truncateAnsi(text, max) {
  const value = String(text || '');
  const limit = Math.max(0, Math.floor(Number(max) || 0));
  if (visibleWidth(value) <= limit) return value;
  if (limit === 0) return '';
  if (limit === 1) return '…';
  let out = '';
  let width = 0;
  let i = 0;
  const re = new RegExp(ANSI_SEQUENCE_SOURCE, 'y');
  while (i < value.length && width < limit - 1) {
    re.lastIndex = i;
    const match = re.exec(value);
    if (match) {
      out += match[0];
      i = re.lastIndex;
      continue;
    }
    out += value[i];
    width += 1;
    i += 1;
  }
  return `${out}…\x1b[0m`;
}

function colorizeLine(text, rgb, depth) {
  return `${ansiFg(rgb, depth)}\x1b[1m${text}\x1b[0m`;
}

function boxLines(contents, width, depth) {
  const inner = Math.max(1, width - 2);
  const borderRgb = gradientRgb(0.42);
  const border = (s) => `${ansiFg(borderRgb, depth)}${s}`;
  const reset = '\x1b[0m';
  const out = [];
  const title = inner >= 23 ? ' OPENBRIDGE PREFLIGHT ' : inner >= 12 ? ' PREFLIGHT ' : '';
  out.push(`${border(`╭─${title}`)}${border('─'.repeat(Math.max(0, inner - title.length - 1)))}${border('╮')}${reset}`);
  const pad = inner >= 6 ? 2 : 0;
  const contentWidth = Math.max(1, inner - pad * 2);
  for (let i = 0; i < contents.length; i++) {
    const item = contents[i];
    if (item && item.kind === 'sep') {
      out.push(`${border('├')}${border('─'.repeat(inner))}${border('┤')}${reset}`);
      continue;
    }
    const padded = padPlain(truncateAnsi(item.colored || item.plain || '', contentWidth), contentWidth);
    out.push(`${border('│')}${reset}${' '.repeat(pad)}${padded}${' '.repeat(pad)}${border('│')}${reset}`);
  }
  out.push(`${border('╰')}${border('─'.repeat(inner))}${border('╯')}${reset}`);
  return out.join('\n');
}

function buildSummaryItems(info = {}) {
  const items = [];
  const depth = info.__depth || 24;
  const push = (plain, colored = null, kind = 'line') => items.push({ kind, plain, colored: colored || plain });
  const pushSep = () => items.push({ kind: 'sep' });

  const inst = info.installation || info.environment || {};
  push('OpenCode Environment', null, 'header');
  if (inst.installed === false || (inst.installed === undefined && inst.binary === null)) {
    push('✖ Not installed', colorizeLine('✖ Not installed', THEME.errorRed, depth));
  } else {
    const version = inst.version ? `  ${inst.version}` : '';
    const line = `✔ Installed${version}`;
    push(line, colorizeLine(line, THEME.opencodeMint, depth));
  }
  if (inst.binary) push(`  Binary   ${inst.binary}`);
  if (inst.configDir || inst.configPath || (Array.isArray(inst.configPaths) && inst.configPaths.length)) {
    const cfg = inst.configDir || (Array.isArray(inst.configPaths) ? inst.configPaths.join(', ') : inst.configPath);
    push(`  Config   ${cfg}`);
  }
  if (inst.authPath || inst.authStatus) {
    const status = inst.authStatus ? ` · ${inst.authStatus}` : '';
    push(`  auth.json ${inst.authPath || '(env)'}${status}`);
  }
  if (inst.claudePath) push(`  Claude   ${inst.claudePath}`);

  pushSep();
  push('Connected Providers', null, 'header');
  const providers = Array.isArray(info.providers) ? info.providers : [];
  if (!providers.length) push('  (none detected)');
  for (const p of providers) {
    const status = providerStatus(p);
    const source = p.authSource || p.tokenSource || p.source || 'auth.json';
    const count = Number.isFinite(p.modelCount) ? p.modelCount : Number(p.models) || 0;
    const id = String(p.id || p.provider || 'unknown').padEnd(16);
    const plain = `${status.text}  ${id} ${source}  ${count} model${count === 1 ? '' : 's'}`;
    const colored = `${ansiFg(status.rgb, depth)}\x1b[1m${status.text}\x1b[0m  ${id} ${source}  ${count} model${count === 1 ? '' : 's'}`;
    push(plain, colored);
  }

  pushSep();
  push('Live Catalog & Active Session Route', null, 'header');
  const catalog = info.catalog || {};
  const total = Number.isFinite(catalog.total) ? catalog.total : Number(catalog.models) || 0;
  const free = Number.isFinite(catalog.free) ? catalog.free : Number(catalog.freeCount) || 0;
  push(`  Chat models   ${total} synced · ${free} free-tier available`);
  const routeLine = info.route ? `  Default route ${info.route}` : null;
  if (routeLine) push(routeLine, colorizeLine(routeLine, THEME.claudeCoral, depth));
  const haikuLine = info.haikuRoute ? `  Haiku route   ${info.haikuRoute}` : null;
  if (haikuLine) push(haikuLine, colorizeLine(haikuLine, THEME.claudeCoral, depth));
  const endpoint = info.proxy?.url || (info.port ? `http://127.0.0.1:${info.port}` : null);
  const proxyLine = endpoint ? `  Proxy         ${endpoint}` : null;
  if (proxyLine) push(proxyLine, colorizeLine(proxyLine, THEME.claudeCoral, depth));
  const session = info.session || {};
  const mode = session.mode || (session.resumed ? 'resumed' : 'new');
  const model = session.model || session.label || '(resolving…)';
  const sessionLine =
    mode === 'resumed'
      ? `Resumed Session · Restored: ${model}`
      : `New Session · Default: ${model}`;
  const fullSessionLine = `  ${sessionLine}`;
  push(fullSessionLine, colorizeLine(fullSessionLine, THEME.claudeCoral, depth));
  if (info.permissionModeNote) {
    const permissionModeLine = `  Permission mode  ${info.permissionModeNote}`;
    push(permissionModeLine, colorizeLine(permissionModeLine, THEME.claudeCoral, depth));
  }
  if (info.autoModeNote) {
    const autoModeLine = `  Auto mode     ${info.autoModeNote}`;
    push(autoModeLine, colorizeLine(autoModeLine, THEME.warnAmber, depth));
  }
  return items;
}

/**
 * Create the preflight UI.
 * enabled=false (default when stderr is not a TTY, NO_COLOR is set, or the
 * caller opts out for -p/--print) prints plain one-line `[openbridge]` statuses
 * to stderr with no ANSI codes and no carriage returns.
 */
export function createPreflight(options = {}) {
  const env = options.env || process.env;
  const stream = options.stream || process.stderr;
  const bannerStream = options.bannerStream || stream;
  const enabled =
    typeof options.enabled === 'boolean' ? options.enabled : supportsAnsi(stream, env);
  const depth = options.depth || detectColorDepth(env);
  const bannerDurationMs = Number.isFinite(options.durationMs)
    ? options.durationMs
    : Number.isFinite(options.logoMs)
      ? options.logoMs
      : Number.isFinite(options.shimmerMs)
        ? options.shimmerMs
        : BANNER_ANIMATION_MS;
  const fps = Number.isFinite(options.fps) && options.fps > 0 ? options.fps : 60;
  const version = options.version || UI_VERSION;

  let spinner = null;
  let cursorHidden = false;
  let bannerCancel = null;

  const write = (s) => {
    try {
      stream.write(s);
    } catch {
      /* stream closed mid-flight — ignore */
    }
  };
  const stopSpinner = () => {
    if (spinner) {
      clearInterval(spinner);
      spinner = null;
    }
  };
  const hideCursor = () => {
    if (!enabled || cursorHidden) return;
    cursorHidden = true;
    write(ANSI.hideCursor);
  };
  const showCursor = () => {
    if (!enabled || !cursorHidden) return;
    cursorHidden = false;
    write(ANSI.showCursor);
  };
  const formatMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

  const ui = {
    enabled,
    depth,
    /** Render the banner (immediate wordmark + arch draw/pulse on TTYs). */
    banner() {
      const player = animateBanner({
        stream: bannerStream,
        env,
        version,
        columns: bannerStream.columns,
        depth,
        animate: options.animate !== false && options.bannerAnimate !== false,
        durationMs: bannerDurationMs,
        fps,
      });
      const cancel = (opts) => player.cancel(opts);
      bannerCancel = cancel;
      return player.promise.finally(() => {
        if (bannerCancel === cancel) bannerCancel = null;
      });
    },

    /** Start a step; returns { update, succeed, fail, warn }. */
    beginStep(label) {
      const started = Date.now();
      if (!enabled) {
        write(`[openbridge] ${label}...\n`);
        return {
          update() {},
          succeed(detail) {
            const ms = Date.now() - started;
            write(`[openbridge] ok: ${label}${detail ? ' — ' + detail : ''} (${formatMs(ms)})\n`);
          },
          fail(detail) {
            const ms = Date.now() - started;
            write(`[openbridge] failed: ${label}${detail ? ' — ' + detail : ''} (${formatMs(ms)})\n`);
          },
          warn(detail) {
            const ms = Date.now() - started;
            write(`[openbridge] warn: ${label}${detail ? ' — ' + detail : ''} (${formatMs(ms)})\n`);
          },
        };
      }

      stopSpinner();
      let frame = 0;
      let suffix = '';
      const spinnerRgb = [THEME.opencodeCyan, THEME.opencodeMint, THEME.white];
      const render = () => {
        const rgb = spinnerRgb[frame % spinnerRgb.length];
        const glyph = SPINNER_FRAMES[frame % SPINNER_FRAMES.length];
        write(
          `${ANSI.clearLine}${ansiFg(rgb, depth)}\x1b[1m${glyph}\x1b[0m ${label}${suffix}`,
        );
      };
      render();
      spinner = setInterval(() => {
        frame = (frame + 1) % SPINNER_FRAMES.length;
        render();
      }, 80);
      if (typeof spinner.unref === 'function') spinner.unref();

      return {
        update(text) {
          if (text) {
            suffix = `  \x1b[2m${text}\x1b[0m`;
            render();
          }
        },
        succeed(detail) {
          stopSpinner();
          const ms = Date.now() - started;
          const tick = `${ansiFg(THEME.opencodeMint, depth)}\x1b[1m✔\x1b[0m`;
          const timing = `\x1b[2m${formatMs(ms)}\x1b[0m`;
          write(`${ANSI.clearLine}${tick} ${label}${detail ? `  \x1b[2m${detail}\x1b[0m` : ''}  ${timing}\n`);
        },
        fail(detail) {
          stopSpinner();
          const ms = Date.now() - started;
          const tick = `${ansiFg(THEME.errorRed, depth)}\x1b[1m✖\x1b[0m`;
          const timing = `\x1b[2m${formatMs(ms)}\x1b[0m`;
          write(`${ANSI.clearLine}${tick} ${label}${detail ? `  ${detail}` : ''}  ${timing}\n`);
        },
        warn(detail) {
          stopSpinner();
          const ms = Date.now() - started;
          const tick = `${ansiFg(THEME.warnAmber, depth)}\x1b[1m▲\x1b[0m`;
          const timing = `\x1b[2m${formatMs(ms)}\x1b[0m`;
          write(`${ANSI.clearLine}${tick} ${label}${detail ? `  ${detail}` : ''}  ${timing}\n`);
        },
      };
    },

    /** A plain detail line under the steps. */
    line(text) {
      if (enabled) write(`  ${text}\n`);
      else write(`[openbridge] ${text}\n`);
    },

    /** Connected-provider status block (kept for callers that only list). */
    providers(providers) {
      for (const p of providers || []) {
        const status = providerStatus(p);
        const detail = p.routable === false ? 'unsupported protocol' : 'connected';
        if (enabled) {
          write(
            `  ${ansiFg(status.rgb, depth)}\x1b[1m${status.text}\x1b[0m ${p.id} \x1b[2m(${detail})\x1b[0m\n`,
          );
        } else {
          write(`[openbridge] ${p.id} (${detail})\n`);
        }
      }
    },

    /** Structured summary box (or clean single-line logs when disabled). */
    summary(info = {}) {
      if (!enabled) {
        const safe = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
        const inst = info.installation || {};
        const parts = [];
        if (inst.installed !== false) {
          parts.push(`OpenCode${inst.version ? ' ' + inst.version : ''} installed`);
        } else {
          parts.push('OpenCode not installed');
        }
        if (inst.binary) parts.push(`binary=${inst.binary}`);
        if (inst.configDir) parts.push(`config=${inst.configDir}`);
        if (inst.authPath) parts.push(`auth.json=${inst.authPath}${inst.authStatus ? ' (' + inst.authStatus + ')' : ''}`);
        if (info.claude?.path || inst.claudePath) parts.push(`claude=${info.claude?.path || inst.claudePath}`);
        write(`[openbridge] environment: ${safe(parts.join(' · '))}\n`);
        for (const p of info.providers || []) {
          const status = providerStatus(p);
          const source = p.authSource || p.tokenSource || p.source || 'auth.json';
          const count = Number.isFinite(p.modelCount) ? p.modelCount : Number(p.models) || 0;
          write(
            `[openbridge] provider ${p.id}: ${status.text.replace(/^[^A-Z]+/, '')} · ${source} · ${count} model${count === 1 ? '' : 's'}\n`,
          );
        }
        const catalog = info.catalog || {};
        const total = Number.isFinite(catalog.total) ? catalog.total : Number(catalog.models) || 0;
        const free = Number.isFinite(catalog.free) ? catalog.free : Number(catalog.freeCount) || 0;
        write(`[openbridge] catalog: ${total} chat models, ${free} free-tier available\n`);
        if (info.route) write(`[openbridge] default route: ${info.route}\n`);
        if (info.haikuRoute) write(`[openbridge] haiku route: ${info.haikuRoute}\n`);
        const endpoint = info.proxy?.url || (info.port ? `http://127.0.0.1:${info.port}` : null);
        if (endpoint) write(`[openbridge] proxy: ${endpoint}\n`);
        const session = info.session || {};
        const mode = session.mode || (session.resumed ? 'resumed' : 'new');
        const model = session.model || session.label || '(resolving)';
        write(
          `[openbridge] session: ${
            mode === 'resumed' ? `Resumed Session · Restored: ${model}` : `New Session · Default: ${model}`
          }\n`,
        );
        if (info.permissionModeNote) write(`[openbridge] permission mode: ${safe(info.permissionModeNote)}\n`);
        if (info.autoModeNote) write(`[openbridge] auto mode: ${safe(info.autoModeNote)}\n`);
        return;
      }
      const infoWithDepth = { ...info, __depth: depth };
      const items = buildSummaryItems(infoWithDepth);
      // Section headers get OpenCode mint/cyan treatment.
      for (const item of items) {
        if (item.kind === 'header') {
          const original = item.plain;
          item.plain = `▸ ${original}`;
          item.colored = colorizeLine(`▸ ${original}`, THEME.opencodeCyan, depth);
        }
      }
      const columns = Math.max(1, Math.floor(Number(stream.columns) || 110));
      // Leave a small margin, but never force the old 58-column floor into a
      // narrower terminal: content wraps to whatever the box can actually hold.
      const maxContentWidth = Math.max(10, Math.min(100, columns - 8));
      const wrappedItems = [];
      for (const item of items) {
        if (item.kind === 'sep') {
          wrappedItems.push(item);
          continue;
        }
        const text = item.colored || item.plain || '';
        if (visibleWidth(text) <= maxContentWidth) {
          wrappedItems.push(item);
          continue;
        }
        for (const part of wrapAnsiText(text, maxContentWidth)) {
          wrappedItems.push({ kind: 'line', plain: stripAnsi(part), colored: part });
        }
      }
      items.length = 0;
      items.push(...wrappedItems);
      let maxLen = 0;
      for (const item of items) {
        if (item.kind === 'sep') continue;
        maxLen = Math.max(maxLen, visibleWidth(item.colored));
      }
      // Keep the classic 68-column box on normal terminals, shrink it to fit
      // narrow ones instead of overflowing the viewport.
      const width = Math.min(Math.max(4, columns - 2), Math.max(68, maxLen + 6));
      write(`\n${boxLines(items, width, depth)}\n\n`);
    },

    /** Formatted help/error block (always plain, never animated). */
    block(text, tone = 'error') {
      const lines = Array.isArray(text) ? text : String(text).split('\n');
      showCursor();
      if (tone === 'error') {
        write(`\n${enabled ? ANSI.red + ANSI.bold : ''}openbridge:${enabled ? ANSI.reset : ''}\n`);
      } else {
        write('\n');
      }
      for (const l of lines) write(`${l}\n`);
    },

    cleanup() {
      stopSpinner();
      if (bannerCancel) {
        const cancel = bannerCancel;
        bannerCancel = null;
        cancel({ redraw: true });
      }
      showCursor();
      if (enabled) {
        // Belt-and-braces: always leave the terminal cursor visible.
        if (cursorHidden) {
          cursorHidden = false;
          write(ANSI.showCursor);
        }
      }
    },
  };
  return ui;
}

/** Non-interactive claude invocations: -p / --print / --output-format json. */
export function isPrintMode(claudeArgs = []) {
  return (claudeArgs || []).some(
    (a) =>
      a === '-p' ||
      a === '--print' ||
      a.startsWith('--print=') ||
      a === '--output-format' ||
      a.startsWith('--output-format=') ||
      a === '--output-format=json' ||
      a === '--output-format=stream-json',
  );
}

export const uiAnsi = ANSI;
