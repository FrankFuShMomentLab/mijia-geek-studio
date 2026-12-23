import fs from 'node:fs';
import path from 'node:path';
import type { GatewayClient } from '../gateway/client';
import { resolveStudioBackupDir } from '../paths';
import type { ToolResponse, Variable } from '../types';
import type { Graph } from '../types/graph';

export interface RuleSnapshotRecord {
    version: 1;
    timestamp: string;
    reason: string;
    graphId: string;
    name: string;
    enable: boolean;
    graph: Graph;
    variables: Array<Variable & { id?: string; scope?: string }>;
}

export interface RuleSnapshotSummary {
    file: string;
    graphId: string;
    name: string;
    enable: boolean;
    reason: string;
    timestamp: string;
    nodeCount: number;
    variableCount: number;
}

function getBackupDir(explicitDir?: string): string | null {
    if (explicitDir) return path.resolve(explicitDir);
    if (process.env.MIJIA_BACKUP_DIR) return path.resolve(process.env.MIJIA_BACKUP_DIR);
    if (process.env.NODE_TEST_CONTEXT) return null;
    return resolveStudioBackupDir();
}

function formatDatePrefix(date: Date = new Date()): string {
    const yy = String(date.getFullYear()).slice(-2);
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yy}${mm}${dd}`;
}

function sanitizeFilenamePart(raw: string): string {
    const cleaned = raw.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_').replace(/\s+/g, '_').replace(/^_+|_+$/g, '');
    return (cleaned || 'rule').slice(0, 48);
}

function nextSnapshotPath(backupDir: string, name: string, graphId: string): string {
    const prefix = `${formatDatePrefix()}_${sanitizeFilenamePart(name)}_${graphId}`;
    let ver = 1;
    while (true) {
        const candidate = path.join(backupDir, `${prefix}_v${ver}.json`);
        if (!fs.existsSync(candidate)) return candidate;
        ver++;
    }
}

function normalizeVariables(raw: Variable[] | Record<string, Variable> | undefined, scope: string): Array<Variable & { id?: string; scope?: string }> {
    if (!raw) return [];
    if (Array.isArray(raw)) {
        return raw.map((item) => ({ ...item, scope: item.scope || scope }));
    }
    return Object.entries(raw).map(([id, item]) => ({ ...item, id, scope }));
}

export function saveRuleSnapshotFromData(
    graph: Graph,
    variables: Array<Variable & { id?: string; scope?: string }>,
    reason: string,
    explicitBackupDir?: string
): string | null {
    const backupDir = getBackupDir(explicitBackupDir);
    if (!backupDir) return null;

    fs.mkdirSync(backupDir, { recursive: true });
    const name = graph.cfg?.userData?.name || graph.id;
    const enable = graph.cfg?.enable ?? false;
    const filePath = nextSnapshotPath(backupDir, name, graph.id);
    const record: RuleSnapshotRecord = {
        version: 1,
        timestamp: new Date().toISOString(),
        reason,
        graphId: graph.id,
        name,
        enable,
        graph: structuredClone(graph),
        variables: structuredClone(variables),
    };
    fs.writeFileSync(filePath, JSON.stringify(record, null, 2), 'utf8');
    return path.basename(filePath);
}

export async function captureRuleSnapshot(
    gateway: GatewayClient,
    graphId: string,
    reason: string,
    existingGraph?: Graph,
    explicitBackupDir?: string
): Promise<string | null> {
    const backupDir = getBackupDir(explicitBackupDir);
    if (!backupDir) return null;

    try {
        let graph = existingGraph;
        if (!graph) {
            const [rawGraph, graphList] = await Promise.all([
                gateway.callApi<Graph>('getGraph', { id: graphId }, 10000),
                gateway.callApi<Array<{ id: string; enable?: boolean; userData?: Graph['cfg']['userData'] }>>('getGraphList', {}, 10000).catch(() => []),
            ]);
            const info = Array.isArray(graphList) ? graphList.find((item) => item.id === graphId) : undefined;
            graph = {
                id: graphId,
                nodes: rawGraph?.nodes || [],
                cfg: rawGraph?.cfg || {
                    id: graphId,
                    enable: info?.enable ?? false,
                    uiType: 'graph',
                    userData: {
                        name: info?.userData?.name || graphId,
                        lastUpdateTime: info?.userData?.lastUpdateTime || 0,
                        transform: info?.userData?.transform || { x: 0, y: 0, scale: 1, rotate: 0 },
                    },
                },
            };
        }

        const scope = `R${graphId}`;
        let variables: Array<Variable & { id?: string; scope?: string }> = [];
        try {
            const rawVars = await gateway.callApi<Variable[] | Record<string, Variable>>('getVarList', { scope }, 10000);
            variables = normalizeVariables(rawVars, scope);
        } catch {
            // 规则可能无作用域或 mock 网关未实现 getVarList，继续保存图快照
        }

        return saveRuleSnapshotFromData(graph, variables, reason, backupDir);
    } catch {
        // 快照失败不应阻断主流程，但尽可能尝试
        return null;
    }
}

export function listRuleSnapshots(explicitBackupDir?: string, graphId?: string): RuleSnapshotSummary[] {
    const backupDir = getBackupDir(explicitBackupDir) || resolveStudioBackupDir();
    if (!fs.existsSync(backupDir)) return [];

    const items: RuleSnapshotSummary[] = [];
    for (const entry of fs.readdirSync(backupDir)) {
        if (!entry.endsWith('.json')) continue;
        const fullPath = path.join(backupDir, entry);
        try {
            const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Partial<RuleSnapshotRecord>;
            if (parsed.version !== 1 || !parsed.graphId || !parsed.graph) continue;
            if (graphId && parsed.graphId !== graphId) continue;
            items.push({
                file: entry,
                graphId: parsed.graphId,
                name: parsed.name || parsed.graphId,
                enable: Boolean(parsed.enable),
                reason: parsed.reason || 'unknown',
                timestamp: parsed.timestamp || '',
                nodeCount: Array.isArray(parsed.graph.nodes) ? parsed.graph.nodes.length : 0,
                variableCount: Array.isArray(parsed.variables) ? parsed.variables.length : 0,
            });
        } catch {
            // skip non-snapshot json files
        }
    }

    items.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.file.localeCompare(a.file));
    return items;
}

export async function rollbackRuleSnapshot(
    gateway: GatewayClient,
    snapshotFile: string,
    explicitBackupDir?: string
): Promise<ToolResponse<{ graphId: string; name: string; enable: boolean; restoredVariables: string[]; preRollbackSnapshot?: string }>> {
    const backupDir = getBackupDir(explicitBackupDir) || resolveStudioBackupDir();
    const safeName = path.basename(snapshotFile);
    if (!safeName || safeName !== snapshotFile || !safeName.endsWith('.json')) {
        return { success: false, error: `无效的快照文件名: ${snapshotFile}` };
    }
    const fullPath = path.join(backupDir, safeName);
    if (!fs.existsSync(fullPath)) {
        return { success: false, error: `快照文件不存在: ${safeName}` };
    }

    let record: RuleSnapshotRecord;
    try {
        record = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as RuleSnapshotRecord;
        if (record.version !== 1 || !record.graphId || !record.graph || !Array.isArray(record.graph.nodes)) {
            return { success: false, error: `快照文件格式无效: ${safeName}` };
        }
    } catch (error) {
        return { success: false, error: `读取快照失败: ${error}` };
    }

    const graphId = record.graphId;
    let preRollbackSnapshot: string | undefined;
    try {
        const list = await gateway.callApi<Array<{ id: string }>>('getGraphList', {}, 10000);
        if (Array.isArray(list) && list.some((g) => g.id === graphId)) {
            const snap = await captureRuleSnapshot(gateway, graphId, 'pre_rollback', undefined, backupDir);
            if (snap) preRollbackSnapshot = snap;
        }
    } catch {
        // ignore if list unavailable
    }

    const restoredVariables: string[] = [];
    const scope = `R${graphId}`;

    // 若目标规则尚未存在，且快照含本规则变量，先写一个空壳规则以初始化作用域
    const vars = record.variables || [];
    try {
        if (vars.length > 0) {
            const existingList = await gateway.callApi<Array<{ id: string }>>('getGraphList', {}, 10000).catch(() => []);
            if (!Array.isArray(existingList) || !existingList.some((g) => g.id === graphId)) {
                await gateway.callApi('setGraph', {
                    id: graphId,
                    nodes: [{ id: 'setup', type: 'onLoad', cfg: { name: 'onLoad', version: 1 }, props: {}, inputs: {}, outputs: { output: [] } }],
                    cfg: {
                        id: graphId,
                        enable: false,
                        uiType: 'graph',
                        userData: {
                            name: record.name,
                            lastUpdateTime: Date.now(),
                            transform: record.graph.cfg?.userData?.transform || { x: 0, y: 0, scale: 1, rotate: 0 },
                        },
                    },
                }, 10000);
            }

            const rawCurrentVars = await gateway.callApi<Variable[] | Record<string, Variable>>('getVarList', { scope }, 10000).catch(() => ({}));
            const currentVarMap = new Map(normalizeVariables(rawCurrentVars, scope).map((v) => [String(v.id), v]));

            for (const v of vars) {
                const vid = v.id;
                if (!vid) continue;
                const vScope = v.scope || scope;
                const vType = v.type === 'string' ? 'string' : 'number';
                const vVal = v.value ?? (vType === 'number' ? 0 : '');
                const vName = v.userData?.name || vid;
                if (!currentVarMap.has(vid)) {
                    await gateway.callApi('createVar', {
                        scope: vScope,
                        id: vid,
                        type: vType,
                        value: vVal,
                        userData: { name: vName },
                    }, 10000);
                    restoredVariables.push(`${vScope}/${vid}`);
                }
            }
        }

        const graphPayload: Graph = {
            id: graphId,
            nodes: record.graph.nodes,
            cfg: {
                id: graphId,
                enable: record.enable,
                uiType: record.graph.cfg?.uiType || 'graph',
                userData: {
                    name: record.name,
                    lastUpdateTime: Date.now(),
                    transform: record.graph.cfg?.userData?.transform || { x: 0, y: 0, scale: 1, rotate: 0 },
                },
            },
        };
        await gateway.callApi('setGraph', graphPayload as unknown as Record<string, unknown>, 10000);

        return {
            success: true,
            data: {
                graphId,
                name: record.name,
                enable: record.enable,
                restoredVariables,
                ...(preRollbackSnapshot ? { preRollbackSnapshot } : {}),
            },
            message: `已将规则 "${record.name}" (${graphId}) 回滚到快照 ${safeName}`,
        };
    } catch (error) {
        return { success: false, error: `回滚快照失败: ${error}` };
    }
}

export async function getGatewayBackups(gateway: GatewayClient): Promise<ToolResponse<unknown>> {
    try {
        const list = await gateway.callApi('getBackupList', { from: 'fds' }, 30000);
        return { success: true, data: list };
    } catch (error) {
        return { success: false, error: `获取网关云端备份列表失败: ${error}` };
    }
}
