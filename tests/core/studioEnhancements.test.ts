import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { GatewayClient } from '../../src/core/gateway/client';
import { saveRuleSnapshotFromData, listRuleSnapshots, rollbackRuleSnapshot } from '../../src/core/backup/snapshot';
import { normalizeMultiInputPorts, validateGraph } from '../../src/core/tools/base';
import { clearMiotSpecCache, fetchMiotSpec, getDevice } from '../../src/core/tools/device';
import { createGraph } from '../../src/core/tools/graph';
import type { Graph, GraphNode } from '../../src/core/types/graph';

function makeNode(
    id: string,
    type: string,
    inputs: Record<string, unknown>,
    outputs: Record<string, string[]>,
    props: Record<string, unknown> = {}
): GraphNode {
    return { id, type, cfg: { name: type, version: 1 }, props, inputs, outputs };
}

test('counter 被识别为事件输出节点，连入 statusLast.input 时产生 warning', () => {
    const g: Graph = {
        id: 'cnt1',
        cfg: { id: 'cnt1', enable: false, uiType: 'graph', userData: { name: 'counter test', lastUpdateTime: 0, transform: { x: 0, y: 0, scale: 1, rotate: 0 } } },
        nodes: [
            makeNode('cnt', 'counter', { input: null, zero: null }, { output: ['last.input'] }),
            makeNode('last', 'statusLast', { input: null }, { output: [] }),
        ],
    };
    const issues = validateGraph(g);
    assert.equal(issues.some((e) => e.type === 'event_to_status_last' && e.level === 'warn'), true);
});

test('normalizeMultiInputPorts 自动为多线汇入的普通输入端口插入 signalOr 保持 App 可编辑', () => {
    const nodes: GraphNode[] = [
        makeNode('in1', 'deviceInput', {}, { output: ['act1.trigger'] }),
        makeNode('in2', 'deviceInput', {}, { output: ['act1.trigger'] }),
        makeNode('act1', 'deviceOutput', { trigger: null }, { output: [] }),
    ];
    const { nodes: normalized, insertedIds } = normalizeMultiInputPorts(nodes);
    assert.deepEqual(insertedIds, ['sigOr1']);
    const sig = normalized.find((n) => n.id === 'sigOr1');
    assert.ok(sig);
    assert.equal(sig.type, 'signalOr');
    assert.deepEqual(sig.inputs, { input0: null, input1: null });
    assert.deepEqual(sig.outputs, { output: ['act1.trigger'] });
    assert.deepEqual(normalized.find((n) => n.id === 'in1')?.outputs.output, ['sigOr1.input0']);
    assert.deepEqual(normalized.find((n) => n.id === 'in2')?.outputs.output, ['sigOr1.input1']);

    const issues = validateGraph({
        id: 'g1',
        nodes: normalized,
        cfg: { id: 'g1', enable: false, uiType: 'graph', userData: { name: 'test', lastUpdateTime: 0, transform: { x: 0, y: 0, scale: 1, rotate: 0 } } },
    });
    assert.equal(issues.some((e) => e.type === 'multiple_incoming'), false);
});

test('createGraph 默认以停用态 (enable=false) 写入网关并补调 changeGraphConfig', async () => {
    let savedCfgEnable: boolean | undefined;
    let toggledEnable: boolean | undefined;
    const gateway = {
        async callApi(method: string, params: Record<string, unknown>): Promise<unknown> {
            if (method === 'getGraphList') return [];
            if (method === 'getVarScopeList') return { scopes: [] };
            if (method === 'getVarList') return {};
            if (method === 'setGraph') {
                savedCfgEnable = (params.cfg as { enable?: boolean })?.enable;
                return undefined;
            }
            if (method === 'changeGraphConfig') {
                toggledEnable = params.enable as boolean;
                return undefined;
            }
            throw new Error(`unexpected ${method}`);
        },
    } as unknown as GatewayClient;

    const res = await createGraph(gateway, {
        name: '安全默认停用测试',
        nodes: [makeNode('wait1', 'delay', { input: null }, { output: [] }, { timeout: 1000 })],
    });
    assert.equal(res.success, true, JSON.stringify(res));
    assert.equal(savedCfgEnable, false);
    assert.equal(toggledEnable, false);
    assert.ok(res.data?.layout);
});

test('MIoT Spec 磁盘缓存与 spec-overrides.json 覆写生效', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mijia-spec-test-'));
    const cacheDir = path.join(tmpDir, 'miot-specs');
    const overridesPath = path.join(tmpDir, 'spec-overrides.json');
    const urn = 'urn:miot-spec-v2:device:light:0000A001:test-lamp:1';

    fs.mkdirSync(cacheDir, { recursive: true });
    const cachedSpec = {
        properties: [
            { siid: 2, piid: 1, desc: 'Light-On', dtype: 'bool', access: ['read', 'write', 'notify'] },
            { siid: 2, piid: 2, desc: 'Light-Brightness', dtype: 'uint8', access: ['read', 'write'], range: { min: 1, max: 100, step: 1 } },
        ],
        events: [],
        triggers: [{ siid: 2, piid: 1, desc: 'Light-On', dtype: 'bool', type: 'prop' }],
        actions: [
            { siid: 2, piid: 1, desc: 'Light-On', dtype: 'bool', type: 'prop' },
            { siid: 2, piid: 2, desc: 'Light-Brightness', dtype: 'uint8', type: 'prop', range: { min: 1, max: 100, step: 1 } },
        ],
        readable: [{ siid: 2, piid: 1, desc: 'Light-On', dtype: 'bool' }],
    };
    const safeFile = urn.replace(/[^a-zA-Z0-9._-]/g, '_') + '.json';
    fs.writeFileSync(path.join(cacheDir, safeFile), JSON.stringify(cachedSpec), 'utf8');
    fs.writeFileSync(overridesPath, JSON.stringify({
        byUrn: {
            [urn]: {
                properties: [
                    { siid: 2, piid: 3, desc: 'Light-ColorTemp', dtype: 'uint32', access: ['read', 'write'], range: { min: 2700, max: 6500, step: 100 } },
                ],
            },
        },
        byDid: {
            lamp1: {
                properties: [
                    { siid: 2, piid: 2, desc: 'Light-Brightness', dtype: 'uint8', access: ['read', 'write'], range: { min: 5, max: 100, step: 1 } },
                ],
            },
        },
    }), 'utf8');

    const prevCache = process.env.MIJIA_SPEC_CACHE_DIR;
    const prevOverrides = process.env.MIJIA_SPEC_OVERRIDES_PATH;
    process.env.MIJIA_SPEC_CACHE_DIR = cacheDir;
    process.env.MIJIA_SPEC_OVERRIDES_PATH = overridesPath;
    clearMiotSpecCache();
    try {
        const spec = await fetchMiotSpec(urn);
        assert.ok(spec.properties?.some((p) => p.siid === 2 && p.piid === 3 && p.range?.max === 6500));

        const gateway = {
            async callApi(method: string): Promise<unknown> {
                if (method === 'getDevList') {
                    return {
                        devList: {
                            lamp1: { name: '客厅主灯', model: 'test.light', modelName: '测试灯', online: true, roomName: '客厅', urn },
                        },
                    };
                }
                throw new Error(`unexpected ${method}`);
            },
        } as unknown as GatewayClient;
        const devRes = await getDevice(gateway, ['lamp1']);
        assert.equal(devRes.success, true);
        const bright = devRes.data?.[0]?.properties?.find((p) => p.piid === 2);
        assert.equal(bright?.range?.min, 5);
    } finally {
        clearMiotSpecCache();
        if (prevCache === undefined) delete process.env.MIJIA_SPEC_CACHE_DIR;
        else process.env.MIJIA_SPEC_CACHE_DIR = prevCache;
        if (prevOverrides === undefined) delete process.env.MIJIA_SPEC_OVERRIDES_PATH;
        else process.env.MIJIA_SPEC_OVERRIDES_PATH = prevOverrides;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('本地快照同日递增版本号 v1/v2 且回滚可恢复节点与变量', async () => {
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mijia-backup-test-'));
    try {
        const originalGraph: Graph = {
            id: '1000000000099',
            nodes: [makeNode('w1', 'delay', { input: null }, { output: [] }, { timeout: 2000 })],
            cfg: { id: '1000000000099', enable: false, uiType: 'graph', userData: { name: '客厅夜灯', lastUpdateTime: 100, transform: { x: 0, y: 0, scale: 1, rotate: 0 } } },
        };
        const f1 = saveRuleSnapshotFromData(originalGraph, [{ id: 'cnt', scope: 'R1000000000099', type: 'number', value: 1, userData: { name: '次数' } }], 'pre_update', backupDir);
        const f2 = saveRuleSnapshotFromData(originalGraph, [], 'pre_update', backupDir);
        assert.ok(f1 && f1.endsWith('_v1.json'));
        assert.ok(f2 && f2.endsWith('_v2.json'));

        const listed = listRuleSnapshots(backupDir, '1000000000099');
        assert.equal(listed.length, 2);

        const apiCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
        const gateway = {
            async callApi(method: string, params: Record<string, unknown>): Promise<unknown> {
                apiCalls.push({ method, params });
                if (method === 'getGraphList') return [{ id: '1000000000099', enable: true, userData: { name: '客厅夜灯' } }];
                if (method === 'getGraph') return { id: '1000000000099', nodes: [] };
                if (method === 'getVarList') return {};
                return undefined;
            },
        } as unknown as GatewayClient;

        const rb = await rollbackRuleSnapshot(gateway, f1!, backupDir);
        assert.equal(rb.success, true, JSON.stringify(rb));
        assert.deepEqual(rb.data?.restoredVariables, ['R1000000000099/cnt']);
        assert.ok(apiCalls.some((c) => c.method === 'createVar' && c.params.id === 'cnt'));
        assert.ok(apiCalls.some((c) => c.method === 'setGraph' && (c.params.nodes as GraphNode[]).length === 1));
    } finally {
        fs.rmSync(backupDir, { recursive: true, force: true });
    }
});
