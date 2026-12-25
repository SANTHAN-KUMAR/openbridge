import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  anthropicPromptText,
  createServeToolTagParser,
  parseServeToolCalls,
  serveChat,
} from '../src/opencode.js';
import { parseSseEvents, startProxy } from '../src/proxy.js';

const jsonReply = (payload, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });

function streamRequest(port, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/v1/messages',
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, raw, events: parseSseEvents(raw) });
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

function parseWithChunks(chunks, tools = [{ name: 'ToolSearch' }, { name: 'Bash' }, { name: 'WebFetch' }]) {
  const textParts = [];
  const toolCalls = [];
  const malformed = [];
  const unclosed = [];
  const parser = createServeToolTagParser({
    tools,
    onText: (s) => textParts.push(s),
    onToolCall: (c) => toolCalls.push(c),
    onMalformedTag: (s) => {
      malformed.push(s);
      textParts.push(s);
    },
    onUnclosedTag: (s) => unclosed.push(s),
  });
  for (const chunk of chunks) parser.push(chunk);
  const flushed = parser.flush();
  return { text: textParts.join(''), toolCalls, malformed, unclosed, sawUnclosedTag: flushed.sawUnclosedTag };
}

test('backtick-quoted tool-call tag in prose is never swallowed or truncated (including exact screenshot shape)', () => {
  const inlineSample =
    'Note the harness: I\'m Claude Code via OpenBridge, and I must call client tools with tags. But wait — the tool list says I can call Claude Code tools with `<openbridge_tool_call>` syntax.';
  const resInline = parseWithChunks([inlineSample]);
  assert.equal(resInline.text, inlineSample);
  assert.equal(resInline.toolCalls.length, 0);
  assert.equal(resInline.sawUnclosedTag, false);

  // Exact newline-before-backtick shape from screenshot: "...tools with\n`<openbridge_tool_call>..."
  const newlineSample =
    'But wait — the tool list says I can call Claude Code tools with\n`<openbridge_tool_call>{"name":"TOOL_NAME","input":{...}}</openbridge_tool_call>`\nLet me proceed.';
  const resNewline = parseWithChunks([newlineSample]);
  assert.equal(resNewline.text, newlineSample);
  assert.equal(resNewline.toolCalls.length, 0);
  assert.equal(resNewline.sawUnclosedTag, false);

  // Non-streaming parseServeToolCalls must also keep quoted examples intact.
  const nonStream = parseServeToolCalls(newlineSample, [{ name: 'Bash' }]);
  assert.equal(nonStream.text, newlineSample);
  assert.equal(nonStream.toolCalls.length, 0);
});

test('quoted example followed by a real tool call preserves the quote and emits only the real call', () => {
  const realCall = '<openbridge_tool_call>{"name":"ToolSearch","input":{"query":"select:WebFetch"}}</openbridge_tool_call>';
  const full =
    'The docs say to use `<openbridge_tool_call>{"name":"TOOL_NAME","input":{...}}</openbridge_tool_call>` tags.\n' +
    `Loading WebFetch now.\n${realCall}`;

  const single = parseWithChunks([full]);
  assert.equal(single.toolCalls.length, 1);
  assert.equal(single.toolCalls[0].name, 'ToolSearch');
  assert.deepEqual(single.toolCalls[0].input, { query: 'select:WebFetch' });
  assert.ok(single.text.includes('`<openbridge_tool_call>{"name":"TOOL_NAME","input":{...}}</openbridge_tool_call>`'));
  assert.ok(single.text.includes('Loading WebFetch now.'));
  assert.ok(!single.text.includes('"query":"select:WebFetch"'));

  // One-character chunking must produce identical output to single-chunk delivery.
  const charByChar = parseWithChunks([...full]);
  assert.equal(charByChar.text, single.text);
  assert.deepEqual(
    charByChar.toolCalls.map((c) => ({ name: c.name, input: c.input })),
    single.toolCalls.map((c) => ({ name: c.name, input: c.input })),
  );
  assert.equal(charByChar.sawUnclosedTag, false);

  // Non-streaming helper must match too.
  const parsed = parseServeToolCalls(full, [{ name: 'ToolSearch' }]);
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].name, 'ToolSearch');
  assert.ok(parsed.text.includes('`<openbridge_tool_call>{"name":"TOOL_NAME","input":{...}}</openbridge_tool_call>`'));
});

test('fenced code block example is ignored while a real tool call outside the fence parses', () => {
  const full = [
    'Example:',
    '```xml',
    '<openbridge_tool_call>{"name":"Bash","input":{"command":"echo fake"}}</openbridge_tool_call>',
    '```',
    '<openbridge_tool_call>{"name":"Bash","input":{"command":"echo real"}}</openbridge_tool_call>',
  ].join('\n');

  const res = parseWithChunks([full]);
  assert.equal(res.toolCalls.length, 1);
  assert.deepEqual(res.toolCalls[0].input, { command: 'echo real' });
  assert.ok(res.text.includes('echo fake'));
  assert.ok(!res.text.includes('echo real'));
});

test('unclosed inline backtick resets on blank line so later real tool call still runs', () => {
  const full =
    'A stray backtick ` in this paragraph.\n\n' +
    '<openbridge_tool_call>{"name":"Bash","input":{"command":"ls"}}</openbridge_tool_call>';
  const res = parseWithChunks([full]);
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'Bash');
  assert.deepEqual(res.toolCalls[0].input, { command: 'ls' });
});

test('partial open tag prefix flushes cleanly at EOF with zero silent loss', () => {
  const res = parseWithChunks(['Comparing x <', 'open', 'bridge_']);
  assert.equal(res.text, 'Comparing x <openbridge_');
  assert.equal(res.toolCalls.length, 0);
  assert.equal(res.sawUnclosedTag, false);
});

test('unclosed real tool call tag at EOF triggers onUnclosedTag instead of silent truncation', () => {
  const res = parseWithChunks(['Checking files.\n', '<openbridge_tool_call>{"name":"Bash","input":{"comm']);
  assert.equal(res.text, 'Checking files.\n');
  assert.equal(res.toolCalls.length, 0);
  assert.equal(res.sawUnclosedTag, true);
  assert.equal(res.unclosed.length, 1);
  assert.ok(res.unclosed[0].startsWith('<openbridge_tool_call>'));
});

test('serve lane handles quoted tags, unclosed tags, and upstream finish_reason=length accurately', async (t) => {
  const logs = [];
  let mode = 'quoted';
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    if (u.pathname === '/api/session' && method === 'POST') return jsonReply({ data: { id: `ses_${mode}` } });
    if (u.pathname.endsWith('/model') || u.pathname.endsWith('/prompt')) return jsonReply({ data: {} });
    if (u.pathname.endsWith('/permission')) return jsonReply({ data: [] });
    if (u.pathname.endsWith('/message') && method === 'GET') {
      if (mode === 'quoted') {
        const text =
          'But wait — the tool list says I can call Claude Code tools with\n' +
          '`<openbridge_tool_call>` syntax.\n' +
          '<openbridge_tool_call>{"name":"ToolSearch","input":{"query":"select:WebFetch"}}</openbridge_tool_call>';
        return jsonReply({
          data: [
            {
              type: 'assistant',
              id: 'msg_q',
              time: { created: 1, completed: 2 },
              finish: 'stop',
              content: [{ type: 'text', text }],
            },
            { type: 'idle', outcome: 'succeeded', time: { created: 3 } },
          ],
        });
      }
      if (mode === 'length') {
        return jsonReply({
          data: [
            {
              type: 'assistant',
              id: 'msg_l',
              time: { created: 1, completed: 2 },
              finish: 'length',
              content: [{ type: 'text', text: 'Half a sentence cut off at limit' }],
            },
            { type: 'idle', outcome: 'succeeded', time: { created: 3 } },
          ],
        });
      }
      if (mode === 'unclosed') {
        return jsonReply({
          data: [
            {
              type: 'assistant',
              id: 'msg_u',
              time: { created: 1, completed: 2 },
              finish: 'stop',
              content: [{ type: 'text', text: 'Running command.\n<openbridge_tool_call>{"name":"Bash"' }],
            },
            { type: 'idle', outcome: 'succeeded', time: { created: 3 } },
          ],
        });
      }
    }
    if (method === 'DELETE') return jsonReply({});
    return jsonReply({}, 404);
  };

  const proxy = await startProxy({
    providers: new Map([
      ['console-freepi', { baseUrl: 'http://serve.test', token: 'tok', compat: 'openai', viaServe: true }],
    ]),
    defaultRoute: { provider: 'console-freepi', modelId: 'deepseek-v4.1-flash' },
    models: [{ id: 'console-freepi/deepseek-v4.1-flash', provider: 'console-freepi', modelId: 'deepseek-v4.1-flash', context: 200000 }],
    ensureServe: async () => ({ url: 'http://serve.test', password: 'pw' }),
    chatImpl: (args) => serveChat({ ...args, pollMs: 5, timeoutMs: 4000 }),
    fetchImpl,
    logger: (line) => logs.push(line),
  });
  t.after(() => proxy.close());

  const tools = [
    { name: 'ToolSearch', description: 'Load deferred tool schemas', input_schema: { type: 'object', properties: { query: { type: 'string' } } } },
    { name: 'Bash', description: 'Run command', input_schema: { type: 'object', properties: { command: { type: 'string' } } } },
  ];

  // 1) Quoted tag + real ToolSearch call
  mode = 'quoted';
  const rQuoted = await streamRequest(proxy.port, {
    model: 'claude-code/console-freepi/deepseek-v4.1-flash',
    stream: true,
    max_tokens: 256,
    tools,
    messages: [{ role: 'user', content: 'fetch docs' }],
  });
  assert.equal(rQuoted.status, 200);
  const quotedText = rQuoted.events
    .filter((e) => e.event === 'content_block_delta' && e.data.delta?.type === 'text_delta')
    .map((e) => e.data.delta.text)
    .join('');
  assert.ok(quotedText.includes('`<openbridge_tool_call>` syntax.'), `expected quoted tag intact, got: ${quotedText}`);
  const toolStarts = rQuoted.events.filter((e) => e.event === 'content_block_start' && e.data.content_block?.type === 'tool_use');
  assert.equal(toolStarts.length, 1);
  assert.equal(toolStarts[0].data.content_block.name, 'ToolSearch');
  assert.equal(rQuoted.events.find((e) => e.event === 'message_delta').data.delta.stop_reason, 'tool_use');

  // 2) Upstream finish_reason: "length" maps to Anthropic stop_reason: "max_tokens"
  mode = 'length';
  const rLen = await streamRequest(proxy.port, {
    model: 'claude-code/console-freepi/deepseek-v4.1-flash',
    stream: true,
    max_tokens: 64,
    tools,
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(rLen.status, 200);
  assert.equal(rLen.events.find((e) => e.event === 'message_delta').data.delta.stop_reason, 'max_tokens');

  // 3) Unclosed real tool tag at EOF surfaces diagnostic notice and logs warning
  mode = 'unclosed';
  const rUnclosed = await streamRequest(proxy.port, {
    model: 'claude-code/console-freepi/deepseek-v4.1-flash',
    stream: true,
    max_tokens: 256,
    tools,
    messages: [{ role: 'user', content: 'run ls' }],
  });
  assert.equal(rUnclosed.status, 200);
  const unclosedText = rUnclosed.events
    .filter((e) => e.event === 'content_block_delta' && e.data.delta?.type === 'text_delta')
    .map((e) => e.data.delta.text)
    .join('');
  assert.match(unclosedText, /Running command\./);
  assert.match(unclosedText, /truncated <openbridge_tool_call> tag/);
  assert.ok(logs.some((l) => l.includes('terminated unclosed tool tag at stream end')));
});

test('buildServePrompt gives unambiguous tool precedence rule and deferred ToolSearch guidance', () => {
  const prompt = anthropicPromptText({
    system: 'You are Claude Code.',
    tools: [
      { name: 'ToolSearch', description: 'Load deferred tools', input_schema: { type: 'object', properties: { query: { type: 'string' } } } },
      { name: 'Bash', description: 'Run shell', input_schema: { type: 'object', properties: { command: { type: 'string' } } } },
    ],
    messages: [{ role: 'user', content: 'inspect repo' }],
  });
  assert.ok(prompt.includes('This tag format is the only way to call client tools in this session'));
  assert.ok(prompt.includes('ignore any conflicting tool-calling syntax'));
  assert.ok(prompt.includes('ToolSearch'));
  assert.ok(prompt.includes('do not quote or reference the tag syntax in prose'));
  const occurrences = prompt.split('<openbridge_tool_call>').length - 1;
  assert.equal(occurrences, 1, 'opening tag example should appear exactly once in the prompt');
});

test('buildServePrompt with useNativeToolBridge uses openbridge_* MCP instructions without conflicting tag protocol', () => {
  const prompt = anthropicPromptText(
    {
      system: 'You are Claude Code.',
      tools: [
        { name: 'ToolSearch', description: 'Load deferred tools', input_schema: { type: 'object', properties: { query: { type: 'string' } } } },
        { name: 'Bash', description: 'Run shell', input_schema: { type: 'object', properties: { command: { type: 'string' } } } },
      ],
      messages: [{ role: 'user', content: 'inspect repo' }],
    },
    { useNativeToolBridge: true },
  );
  assert.ok(prompt.includes('openbridge_ToolSearch'));
  assert.ok(prompt.includes('openbridge_*'));
  assert.ok(prompt.includes('never end your turn after merely stating that you will load or call a tool'));
  assert.ok(!prompt.includes('<openbridge_tool_call>'), 'must not tell the model to use tag syntax when native MCP bridge is active');
  assert.ok(!prompt.includes('Available tools (JSON):'), 'must not duplicate tool schemas into prompt when native MCP bridge is active');
});

test('serveChat switches prompt instructions based on whether native MCP bridge agent is active', async () => {
  const prompts = [];
  let rejectAgent = false;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    if (u.pathname === '/api/session' && method === 'POST') {
      const payload = JSON.parse(init.body || '{}');
      if (rejectAgent && payload.agent === 'openbridge') {
        return jsonReply({ error: 'unknown agent openbridge' }, 400);
      }
      return jsonReply({ data: { id: rejectAgent ? 'ses_fallback' : 'ses_bridge' } });
    }
    if (u.pathname.endsWith('/prompt') && method === 'POST') {
      prompts.push(JSON.parse(init.body || '{}').text || '');
      return jsonReply({ data: {} });
    }
    if (u.pathname.endsWith('/model')) return jsonReply({ data: {} });
    if (u.pathname.endsWith('/permission')) return jsonReply({ data: [] });
    if (u.pathname.endsWith('/message') && method === 'GET') {
      return jsonReply({
        data: [
          { type: 'assistant', id: 'm1', time: { created: 1, completed: 2 }, finish: 'stop', content: [{ type: 'text', text: 'Done.' }] },
          { type: 'idle', outcome: 'succeeded', time: { created: 3 } },
        ],
      });
    }
    if (method === 'DELETE') return jsonReply({});
    return jsonReply({}, 404);
  };
  const fakeBridge = { registerSession: () => () => {} };
  const body = {
    tools: [
      { name: 'ToolSearch', description: 'Load deferred tools', input_schema: { type: 'object', properties: { query: { type: 'string' } } } },
    ],
    messages: [{ role: 'user', content: 'fetch docs' }],
  };

  rejectAgent = false;
  await serveChat({
    server: { url: 'http://serve.test', password: 'pw' },
    providerID: 'console-freepi',
    modelId: 'deepseek-v4.1-flash',
    body,
    fetchImpl,
    toolBridge: fakeBridge,
    pollMs: 5,
    timeoutMs: 3000,
  });

  rejectAgent = true;
  await serveChat({
    server: { url: 'http://serve.test', password: 'pw' },
    providerID: 'console-freepi',
    modelId: 'deepseek-v4.1-flash',
    body,
    fetchImpl,
    toolBridge: fakeBridge,
    pollMs: 5,
    timeoutMs: 3000,
  });

  assert.equal(prompts.length, 2);
  assert.ok(prompts[0].includes('openbridge_ToolSearch'));
  assert.ok(!prompts[0].includes('<openbridge_tool_call>'), 'active bridge must not emit conflicting tag prompt');
  assert.ok(prompts[1].includes('<openbridge_tool_call>'), 'rejected bridge fallback must emit tag prompt');
});

test('serve lane emits a visible warning when a malformed or unknown tool tag is ignored', async (t) => {
  const logs = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    if (u.pathname === '/api/session' && method === 'POST') return jsonReply({ data: { id: 'ses_bad_tag' } });
    if (u.pathname.endsWith('/model') || u.pathname.endsWith('/prompt')) return jsonReply({ data: {} });
    if (u.pathname.endsWith('/permission')) return jsonReply({ data: [] });
    if (u.pathname.endsWith('/message') && method === 'GET') {
      return jsonReply({
        data: [
          {
            type: 'assistant',
            id: 'msg_bad',
            time: { created: 1, completed: 2 },
            finish: 'stop',
            content: [{ type: 'text', text: 'Let me load it.\n<openbridge_tool_call>{"name":"WebFetch","url":"https://example.com"}</openbridge_tool_call>' }],
          },
          { type: 'idle', outcome: 'succeeded', time: { created: 3 } },
        ],
      });
    }
    if (method === 'DELETE') return jsonReply({});
    return jsonReply({}, 404);
  };
  const proxy = await startProxy({
    providers: new Map([
      ['console-freepi', { baseUrl: 'http://serve.test', token: 'tok', compat: 'openai', viaServe: true }],
    ]),
    defaultRoute: { provider: 'console-freepi', modelId: 'deepseek-v4.1-flash' },
    models: [{ id: 'console-freepi/deepseek-v4.1-flash', provider: 'console-freepi', modelId: 'deepseek-v4.1-flash', context: 200000 }],
    ensureServe: async () => ({ url: 'http://serve.test', password: 'pw' }),
    chatImpl: (args) => serveChat({ ...args, pollMs: 5, timeoutMs: 4000 }),
    fetchImpl,
    logger: (line) => logs.push(line),
  });
  t.after(() => proxy.close());

  const res = await streamRequest(proxy.port, {
    model: 'claude-code/console-freepi/deepseek-v4.1-flash',
    stream: true,
    max_tokens: 128,
    tools: [{ name: 'ToolSearch', description: 'Load deferred tool schemas', input_schema: { type: 'object' } }],
    messages: [{ role: 'user', content: 'fetch docs' }],
  });
  assert.equal(res.status, 200);
  const text = res.events
    .filter((e) => e.event === 'content_block_delta' && e.data.delta?.type === 'text_delta')
    .map((e) => e.data.delta.text)
    .join('');
  assert.match(text, /ignored malformed or unknown <openbridge_tool_call> tag/);
  assert.ok(logs.some((l) => l.includes('ignored malformed or unknown tool tag')));
});
