// Regression coverage for Issue #213 P0: safe permission profiles on
// non-Claude/native-unavailable launch lanes, while preserving native Claude
// launches, user settings/hooks, and explicit opt-in behavior.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCli } from '../bin/cli.js';
import {
  autoModeCompatibilityWarning,
  claudeRouteSupportsAutoMode,
  createLaunchSettings,
  getSettingsFlagValue,
  hasPermissionModeFlag,
  mergePermissionOverlay,
  normalizeClaudePermissionMode,
  parseClaudeAllowedTools,
  readCustomSettingsValue,
  resolveClaudePermissionProfile,
  stripSettingsFlag,
  withPermissionModeArg,
} from '../src/runner.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(ROOT, 'bin', 'cli.js');

const NON_NATIVE = {
  model: 'claude-code/opencode/big-pickle',
  anthropicNative: false,
  viaServe: true,
  protocol: 'serve',
};

const NATIVE = {
  model: 'claude-code/anthropic/claude-sonnet-4-5',
  anthropicNative: true,
  viaServe: false,
  protocol: 'anthropic-messages',
};

test('permission profile defaults non-Claude/native-unavailable lanes to acceptEdits via isolated settings', () => {
  const profile = resolveClaudePermissionProfile({ ...NON_NATIVE, env: {}, claudeArgs: [] });
  assert.equal(profile.supportsAutoMode, false);
  assert.equal(profile.active, true);
  assert.equal(profile.source, 'safe-default');
  assert.equal(profile.defaultMode, 'acceptEdits');
  assert.equal(profile.bypassPermissions, false, 'bypassPermissions must never be enabled silently');
  assert.equal(profile.hookAttached, true);
  assert.equal(profile.modeLabel, 'auto-safe');
  assert.deepEqual(profile.settings.permissions, { defaultMode: 'acceptEdits', disableAutoMode: 'disable' });
  assert.ok(profile.settings.hooks.PreToolUse[0].hooks[0].command.includes('permission-hook.js'));
  assert.ok(autoModeCompatibilityWarning(NON_NATIVE));
});

test('native Claude launch permission profile is unchanged by default', () => {
  assert.equal(claudeRouteSupportsAutoMode(NATIVE), true);
  assert.equal(autoModeCompatibilityWarning(NATIVE), null);
  const profile = resolveClaudePermissionProfile({ ...NATIVE, env: {}, claudeArgs: [] });
  assert.equal(profile.supportsAutoMode, true);
  assert.equal(profile.active, false);
  assert.equal(profile.settings, null);
  assert.equal(profile.defaultMode, null);
  assert.equal(profile.bypassPermissions, false);
});

test('explicit permission mode, allow rules, and bypass opt-ins are applied and validated', () => {
  const viaEnv = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: {
      OPENBRIDGE_PERMISSION_MODE: 'bypassPermissions',
      OPENBRIDGE_ALLOWED_TOOLS: 'Bash(npm test:*), Read',
    },
    claudeArgs: [],
  });
  assert.equal(viaEnv.defaultMode, 'bypassPermissions');
  assert.equal(viaEnv.bypassPermissions, true);
  assert.deepEqual(viaEnv.settings, {
    permissions: { defaultMode: 'bypassPermissions', allow: ['Bash(npm test:*)', 'Read'] },
  });

  const viaFlag = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: { OPENBRIDGE_ALLOWED_TOOLS: 'Read' },
    permissionMode: 'plan',
    allowedTools: ['Bash(git status)', 'Read'],
  });
  assert.equal(viaFlag.hookAttached, false);
  const manual = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: {},
    permissionMode: 'default',
  });
  assert.equal(manual.modeLabel, 'manual');
  assert.equal(manual.hookAttached, false);
  assert.deepEqual(manual.settings, { permissions: { defaultMode: 'default' } });
  assert.deepEqual(withPermissionModeArg([], 'default'), ['--permission-mode', 'manual']);
  assert.equal(viaFlag.source, 'flag');
  assert.equal(viaFlag.defaultMode, 'plan');
  assert.deepEqual(viaFlag.settings, {
    permissions: { defaultMode: 'plan', allow: ['Read', 'Bash(git status)'] },
  });

  const jsonEnv = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: { OPENBRIDGE_ALLOWED_TOOLS: '["Bash(ls)", "Edit"]' },
  });
  assert.deepEqual(jsonEnv.allow, ['Bash(ls)', 'Edit']);

  const invalid = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: { OPENBRIDGE_PERMISSION_MODE: 'not-a-mode' },
  });
  assert.equal(invalid.invalidMode, 'not-a-mode');
  assert.equal(invalid.defaultMode, 'acceptEdits');
  assert.equal(invalid.bypassPermissions, false);
});

test('explicit Claude args take precedence over injected permission settings', () => {
  const explicitMode = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: {},
    claudeArgs: ['--permission-mode', 'default'],
  });
  assert.equal(explicitMode.source, 'claude-args');
  assert.equal(explicitMode.defaultMode, null);
  assert.equal(explicitMode.settings, null);

  const explicitBypass = resolveClaudePermissionProfile({
    ...NON_NATIVE,
    env: {},
    claudeArgs: ['--dangerously-skip-permissions'],
  });
  assert.equal(explicitBypass.bypassPermissions, true);
  assert.equal(explicitBypass.defaultMode, null);

  assert.deepEqual(withPermissionModeArg(['-p', 'hi'], 'acceptEdits'), ['--permission-mode', 'acceptEdits', '-p', 'hi']);
  assert.deepEqual(withPermissionModeArg(['--permission-mode', 'plan'], 'acceptEdits'), ['--permission-mode', 'plan']);
  assert.deepEqual(withPermissionModeArg(['--dangerously-skip-permissions'], 'acceptEdits'), ['--dangerously-skip-permissions']);
  assert.equal(hasPermissionModeFlag(['--permission-mode=plan']), true);
});

test('parseCli accepts explicit permission opt-in flags and rejects invalid modes', () => {
  const parsed = parseCli([
    '--permission-mode', 'plan',
    '--allow-tool', 'Bash(npm test:*)',
    '--allow-tool=Read',
    'claude', '--allowedTools', 'Bash(ls)',
  ]);
  assert.equal(parsed.flags.permissionMode, 'plan');
  assert.deepEqual(parsed.flags.allowedTools, ['Bash(npm test:*)', 'Read']);
  assert.deepEqual(parsed.claudeArgs, ['--allowedTools', 'Bash(ls)']);

  assert.deepEqual(parseCli(['claude', '--permission-mode', 'plan']).claudeArgs, ['--permission-mode', 'plan']);
  assert.throws(
    () => parseCli(['--permission-mode', 'bogus', 'claude']),
    (err) => err.usageError === true && /Invalid --permission-mode/.test(err.message),
  );
  assert.equal(normalizeClaudePermissionMode('acceptedits'), 'acceptEdits');
  assert.deepEqual(parseClaudeAllowedTools('Read, WebSearch'), ['Read', 'WebSearch']);
});

test('createLaunchSettings writes permissions without touching existing user settings', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'ob-perm-settings-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { XDG_CACHE_HOME: join(home, 'cache') };
  const userSettings = join(home, '.claude', 'settings.json');
  await mkdir(dirname(userSettings), { recursive: true });
  const originalUser = JSON.stringify({ permissions: { allow: ['Read'] }, hooks: { PreToolUse: [] } }, null, 2);
  await writeFile(userSettings, originalUser);

  const launch = createLaunchSettings({
    model: null,
    extraSettings: { permissions: { defaultMode: 'acceptEdits', allow: ['Bash(npm test:*)'] } },
    env,
    homedir: home,
    pid: 9001,
    now: 1700000000001,
  });
  assert.ok(launch);
  const written = JSON.parse(await readFile(launch.path, 'utf8'));
  assert.deepEqual(written, {
    permissions: { defaultMode: 'acceptEdits', allow: ['Bash(npm test:*)'] },
  });
  assert.equal(await readFile(userSettings, 'utf8'), originalUser, 'user settings/hooks stay untouched');
  launch.cleanup();
});

test('docs document the safe default and explicit permission opt-ins', async () => {
  const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
  const troubleshooting = await readFile(join(ROOT, 'docs', 'troubleshooting.md'), 'utf8');
  const help = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(help.status, 0, help.stderr);
  for (const text of [readme, troubleshooting, help.stdout]) {
    assert.match(text, /acceptEdits/);
    assert.match(text, /OPENBRIDGE_PERMISSION_MODE/);
    assert.match(text, /OPENBRIDGE_ALLOWED_TOOLS|--allow-tool/);
  }
  assert.match(readme, /bypassPermissions/);
  assert.match(readme, /never enabled silently/i);
  assert.match(troubleshooting, /never[\s\S]{0,80}silently enables `bypassPermissions`/i);
});

test('custom settings overlay preserves user hooks/permissions and does not mutate the source', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ob-custom-settings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const customPath = join(root, 'custom-settings.json');
  const custom = {
    model: 'user-model',
    permissions: { allow: ['Read'], deny: ['Bash(rm *)'], ask: ['Write'], disableAutoMode: 'enable' },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'user-hook' }] }] },
    userKey: true,
  };
  await writeFile(customPath, JSON.stringify(custom, null, 2));
  const parsed = readCustomSettingsValue(customPath, root);
  assert.equal(parsed.ok, true);
  const profile = resolveClaudePermissionProfile({ ...NON_NATIVE, env: {}, permissionMode: 'auto-safe' });
  const merged = mergePermissionOverlay(parsed.value, profile.settings);
  assert.equal(merged.model, 'user-model');
  assert.equal(merged.userKey, true);
  assert.deepEqual(merged.permissions.deny, ['Bash(rm *)']);
  assert.deepEqual(merged.permissions.ask, ['Write']);
  assert.deepEqual(merged.permissions.allow.sort(), ['Read'].concat(profile.allow).sort());
  assert.equal(merged.permissions.disableAutoMode, 'enable', 'explicit user disableAutoMode is preserved');
  assert.equal(merged.hooks.PreToolUse.length, 2, 'user hook retained and OpenBridge hook appended');
  assert.equal(merged.hooks.PreToolUse[0].hooks[0].command, 'user-hook');
  assert.ok(merged.hooks.PreToolUse[1].hooks[0].command.includes('permission-hook.js'));
  assert.deepEqual(JSON.parse(await readFile(customPath, 'utf8')), custom, 'source settings file is untouched');
  assert.equal(getSettingsFlagValue(['--settings', customPath]), customPath);
  assert.deepEqual(stripSettingsFlag(['--settings', customPath, '-p', 'hi']), ['-p', 'hi']);
});

test('unparseable or missing custom settings fall back cleanly', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ob-bad-settings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const badPath = join(root, 'bad.json');
  await writeFile(badPath, '{not json');
  assert.equal(readCustomSettingsValue(badPath, root).ok, false);
  assert.equal(readCustomSettingsValue(join(root, 'missing.json'), root).ok, false);
});

test('CLI launch seeds non-Claude isolated settings with acceptEdits and preserves user settings', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'ob-perm-cli-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const binDir = join(home, 'bin');
  const dataHome = join(home, 'data');
  const configHome = join(home, 'config');
  const cacheHome = join(home, 'cache');
  await mkdir(binDir, { recursive: true });
  await mkdir(join(dataHome, 'opencode'), { recursive: true });
  await mkdir(join(configHome, 'opencode'), { recursive: true });
  await writeFile(
    join(dataHome, 'opencode', 'auth.json'),
    JSON.stringify({ opencode: { type: 'api', key: 'oc_test_key_1234567890' } }),
  );
  await writeFile(
    join(configHome, 'opencode', 'opencode.json'),
    JSON.stringify({ model: 'opencode/big-pickle' }),
  );
  const opencodeJs = join(home, 'fake-opencode.mjs');
  await writeFile(
    opencodeJs,
    [
      "const args = process.argv.slice(2);",
      "if (args.includes('--version')) { console.log('2.5.1'); process.exit(0); }",
      "if (args[0] === 'models') { console.log('opencode/big-pickle'); process.exit(0); }",
      'process.exit(0);',
    ].join('\n'),
  );
  const claudeJs = join(home, 'fake-claude.mjs');
  await writeFile(
    claudeJs,
    [
      "import { readFileSync, writeFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      'if (process.env.FAKE_CLAUDE_ARGS) writeFileSync(process.env.FAKE_CLAUDE_ARGS, JSON.stringify(args));',
      'const si = args.indexOf("--settings");',
      'if (si >= 0 && args[si + 1] && process.env.FAKE_CLAUDE_SETTINGS_COPY) {',
      '  writeFileSync(process.env.FAKE_CLAUDE_SETTINGS_COPY, readFileSync(args[si + 1], "utf8"));',
      '}',
      'process.exit(0);',
    ].join('\n'),
  );
  const writeShim = async (name, jsPath) => {
    if (process.platform === 'win32') {
      const shim = join(binDir, `${name}.cmd`);
      await writeFile(shim, `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`);
      return shim;
    }
    const shim = join(binDir, name);
    await writeFile(shim, `#!/bin/sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`);
    await chmod(shim, 0o755);
    return shim;
  };
  await writeShim('opencode', opencodeJs);
  const claudeShim = await writeShim('claude', claudeJs);

  const argsFile = join(home, 'args.json');
  const settingsCopy = join(home, 'settings-copy.json');
  const userSettings = join(home, '.claude', 'settings.json');
  await mkdir(dirname(userSettings), { recursive: true });
  const originalUser = JSON.stringify({ permissions: { allow: ['Read'] }, hooks: { PreToolUse: [] } });
  await writeFile(userSettings, originalUser);

  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'appdata'),
    LOCALAPPDATA: join(home, 'local'),
    XDG_DATA_HOME: dataHome,
    XDG_CONFIG_HOME: configHome,
    XDG_CACHE_HOME: cacheHome,
    PATH: `${binDir}${delimiter}${process.env.PATH || ''}`,
    PATHEXT: process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD',
    CLAUDE_PATH: claudeShim,
    OPENBRIDGE_OFFLINE: '1',
    OPENBRIDGE_LIVE_CATALOG: '0',
    FAKE_CLAUDE_ARGS: argsFile,
    FAKE_CLAUDE_SETTINGS_COPY: settingsCopy,
  };

  const run = spawnSync(process.execPath, [CLI, 'claude', '-p', 'hi'], {
    env,
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /launch permissions use acceptEdits/i);
  const args = JSON.parse(await readFile(argsFile, 'utf8'));
  assert.ok(args.includes('--settings'));
  assert.equal(args.includes('--permission-mode'), false, 'isolated settings carry the default, not a competing CLI flag');
  assert.equal(args.includes('--dangerously-skip-permissions'), false);
  const settings = JSON.parse(await readFile(settingsCopy, 'utf8'));
  assert.deepEqual(settings.permissions, { defaultMode: 'acceptEdits', disableAutoMode: 'disable' });
  assert.ok(settings.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command.includes('permission-hook.js'));
  assert.equal(await readFile(userSettings, 'utf8'), originalUser, 'user settings/hooks stay untouched');

  // Explicit opt-in via OpenBridge flags merges allow rules and selected mode.
  const opted = spawnSync(
    process.execPath,
    [CLI, '--permission-mode', 'plan', '--allow-tool', 'Bash(npm test:*)', 'claude', '-p', 'hi'],
    { env, encoding: 'utf8', timeout: 60000 },
  );
  assert.equal(opted.status, 0, opted.stderr);
  const optedSettings = JSON.parse(await readFile(settingsCopy, 'utf8'));
  assert.deepEqual(optedSettings.permissions, {
    defaultMode: 'plan',
    allow: ['Bash(npm test:*)'],
  });

  // Valid custom --settings is merged into a temp overlay without mutating the source.
  const customPath = join(home, 'custom-settings.json');
  const customSettings = {
    userKey: true,
    permissions: { allow: ['Read'], deny: ['Bash(rm *)'], ask: ['Write'] },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'user-hook' }] }] },
  };
  await writeFile(customPath, JSON.stringify(customSettings, null, 2));
  const customRun = spawnSync(
    process.execPath,
    [CLI, 'claude', '--settings', customPath, '-p', 'hi'],
    { env, encoding: 'utf8', timeout: 60000 },
  );
  assert.equal(customRun.status, 0, customRun.stderr);
  const mergedSettings = JSON.parse(await readFile(settingsCopy, 'utf8'));
  assert.equal(mergedSettings.userKey, true);
  assert.deepEqual(mergedSettings.permissions.deny, ['Bash(rm *)']);
  assert.deepEqual(mergedSettings.permissions.ask, ['Write']);
  assert.ok(mergedSettings.permissions.allow.includes('Read'));
  assert.equal(mergedSettings.permissions.defaultMode, 'acceptEdits');
  assert.equal(mergedSettings.hooks.PreToolUse.length, 2);
  assert.equal(mergedSettings.hooks.PreToolUse[0].hooks[0].command, 'user-hook');
  assert.deepEqual(JSON.parse(await readFile(customPath, 'utf8')), customSettings);

  // Malformed custom settings falls back to CLI mode with an explicit warning.
  const badPath = join(home, 'bad-settings.json');
  await writeFile(badPath, '{bad json');
  const badRun = spawnSync(
    process.execPath,
    [CLI, 'claude', '--settings', badPath, '-p', 'hi'],
    { env, encoding: 'utf8', timeout: 60000 },
  );
  assert.equal(badRun.status, 0, badRun.stderr);
  assert.match(badRun.stderr, /custom --settings could not be parsed/i);
});
