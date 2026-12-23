import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { GatewayManager } from '../../src/core/gateway/manager';
import { CanvasBridgeHub } from '../../src/mcp/canvasBridge';
import { startHttpServer, type RunningHttpServer } from '../../src/mcp/http';

const TOKEN = 'canvas-test-token';

function stubManager(): GatewayManager {
  return {
    gateway: null,
    isConnected() { return false; },
    async connect() { throw new Error('stub: 不连接真实网关'); },
    async disconnect() { /* noop */ },
    ensureConnected() { throw new Error('网关未连接'); },
  };
}

function rawRequest(port: number, options: http.RequestOptions, body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, ...options }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function connectClient(server: RunningHttpServer, headers: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: 'canvas-http-test', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers },
  });
  await client.connect(transport);
  return client;
}

test('CanvasBridgeHub：心跳超时淘汰、多标签按主机优先与离线引导', async () => {
  const hub = new CanvasBridgeHub({ heartbeatTtlMs: 1_000, defaultCommandTimeoutMs: 500 });
  try {
    const offline = await hub.executeAction({ action: 'status', gatewayHost: '192.0.2.10' });
    assert.equal(offline.open, false);
    assert.equal(offline.connected, false);
    assert.match(offline.message ?? '', /extension/);

    hub.recordHeartbeat(
      {
        tabId: 101,
        url: 'http://192.0.2.10/#/',
        title: '米家自动化极客版',
        loggedIn: true,
        activeRuleId: '1000000000001',
        activeRuleName: '客厅-我来了开灯',
        hasUnsavedChanges: false,
      },
      10_000
    );
    const alive = hub.getStatus('192.0.2.10', 10_500);
    assert.equal(alive.open, true);
    assert.equal(alive.connected, true);
    assert.equal(alive.tabId, 101);
    assert.equal(alive.activeRuleId, '1000000000001');

    const expired = hub.getStatus('192.0.2.10', 11_500);
    assert.equal(expired.open, false);
    assert.equal(expired.connected, false);
  } finally {
    hub.close();
  }
});

test('CanvasBridgeHub：长轮询即时唤醒与 enqueueCommand -> result 闭环', async () => {
  const hub = new CanvasBridgeHub({ heartbeatTtlMs: 10_000, defaultCommandTimeoutMs: 2_000 });
  try {
    hub.recordHeartbeat({
      tabId: 202,
      url: 'http://192.0.2.10/#/',
      title: '米家自动化极客版',
      loggedIn: true,
    });

    const pollPromise = hub.poll(5_000, undefined, '192.0.2.10');
    const actionPromise = hub.executeAction({
      action: 'focus_rule',
      id: '1000000000001',
      name: '客厅-我来了开灯',
      gatewayHost: '192.0.2.10',
    });

    const cmd = await pollPromise;
    assert.ok(cmd);
    assert.equal(cmd.action, 'focus_rule');
    assert.equal(cmd.id, '1000000000001');

    const matched = hub.handleResult({
      commandId: cmd.commandId,
      ok: true,
      tabId: 202,
      url: 'http://192.0.2.10/#/graph/1000000000001',
      data: {
        switched: true,
        ruleId: '1000000000001',
        mode: 'hash_router_no_reload',
        loggedIn: true,
        activeRuleId: '1000000000001',
        activeRuleName: '客厅-我来了开灯',
        hasUnsavedChanges: false,
      },
    });
    assert.equal(matched, true);

    const res = await actionPromise;
    assert.equal(res.ok, true);
    assert.equal(res.open, true);
    assert.equal(res.tabId, 202);
    assert.equal(res.activeRuleId, '1000000000001');
    assert.equal((res.actionResult as { switched?: boolean }).switched, true);
  } finally {
    hub.close();
  }
});

test('HTTP /canvas/* 路由与 mijia_browser_canvas 工具端到端闭环 + Host/Token 防护', async () => {
  const hub = new CanvasBridgeHub({ heartbeatTtlMs: 30_000, defaultCommandTimeoutMs: 2_000 });
  const server = await startHttpServer({
    host: '127.0.0.1',
    port: 0,
    authToken: TOKEN,
    gatewayManager: stubManager(),
    canvasHub: hub,
  });

  let client: Client | null = null;
  try {
    // 1. 安全校验：Host 与 Bearer Token 对 /canvas/* 同样生效
    const badHost = await rawRequest(server.port, {
      method: 'GET',
      path: '/canvas/status',
      headers: { Host: `evil.example.com:${server.port}`, Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(badHost.status, 403);

    const noAuth = await rawRequest(server.port, {
      method: 'GET',
      path: '/canvas/status',
    });
    assert.equal(noAuth.status, 401);

    // 2. 扩展上报心跳
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TOKEN}`,
    };
    const hbRes = await fetch(`${baseUrl}/canvas/heartbeat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        tabId: 100001,
        url: 'http://192.0.2.10/#/',
        title: '米家自动化极客版',
        loggedIn: true,
        activeRuleId: null,
        hasUnsavedChanges: false,
        extensionVersion: '1.0.0',
      }),
    });
    assert.equal(hbRes.status, 200);
    const hbJson = (await hbRes.json()) as { ok: boolean; receivedAt: number };
    assert.equal(hbJson.ok, true);
    assert.ok(hbJson.receivedAt > 0);

    // 3. GET /canvas/status 查询在线状态
    const statusRes = await fetch(`${baseUrl}/canvas/status?gatewayHost=192.0.2.10`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { ok: boolean; open: boolean; tabId: number };
    assert.equal(statusJson.open, true);
    assert.equal(statusJson.tabId, 100001);

    // 4. 并发挂起 /canvas/poll，MCP 客户端调用 mijia_browser_canvas(focus_rule)，扩展回传 /canvas/result
    client = await connectClient(server, { Authorization: `Bearer ${TOKEN}` });
    const pollFetch = fetch(`${baseUrl}/canvas/poll?waitMs=5000&gatewayHost=192.0.2.10`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });

    const toolPromise = client.callTool({
      name: 'mijia_browser_canvas',
      arguments: { action: 'focus_rule', id: '1000000000002', name: '客厅-示例场景' },
    });

    const polled = (await (await pollFetch).json()) as {
      ok: boolean;
      command: { commandId: string; action: string; id?: string } | null;
    };
    assert.equal(polled.ok, true);
    assert.ok(polled.command);
    assert.equal(polled.command.action, 'focus_rule');
    assert.equal(polled.command.id, '1000000000002');

    const postResult = await fetch(`${baseUrl}/canvas/result`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        commandId: polled.command.commandId,
        ok: true,
        tabId: 100001,
        data: {
          switched: true,
          ruleId: '1000000000002',
          mode: 'hash_router_no_reload',
          loggedIn: true,
          activeRuleId: '1000000000002',
          activeRuleName: '客厅-示例场景',
        },
      }),
    });
    assert.equal(postResult.status, 200);
    assert.deepEqual(await postResult.json(), { ok: true, matched: true });

    const toolRes = await toolPromise;
    assert.notEqual(toolRes.isError, true);
    const structured = toolRes.structuredContent as Record<string, unknown>;
    assert.equal(structured.open, true);
    assert.equal(structured.activeRuleId, '1000000000002');
    assert.equal(structured.activeRuleName, '客厅-示例场景');
    assert.equal((structured.actionResult as { switched?: boolean }).switched, true);

    // 5. POST /canvas/command 测试 read_draft 路由
    const draftPoll = fetch(`${baseUrl}/canvas/poll?waitMs=5000`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    const draftCmd = fetch(`${baseUrl}/canvas/command`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'read_draft', gatewayHost: '192.0.2.10' }),
    });
    const draftPolled = (await (await draftPoll).json()) as {
      command: { commandId: string; action: string } | null;
    };
    assert.equal(draftPolled.command?.action, 'read_draft');
    await fetch(`${baseUrl}/canvas/result`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        commandId: draftPolled.command!.commandId,
        ok: true,
        data: { found: true, activeRuleId: '1000000000002', tempRuleIds: ['1000000000002'] },
      }),
    });
    const draftBody = (await (await draftCmd).json()) as { ok: boolean; draft?: { found?: boolean } };
    assert.equal(draftBody.ok, true);
    assert.equal(draftBody.draft?.found, true);

    // 6. 空闲超时返回 command: null
    const idleRes = await fetch(`${baseUrl}/canvas/poll?waitMs=20`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.deepEqual(await idleRes.json(), { ok: true, command: null });
  } finally {
    await client?.close();
    await server.close();
  }
});
