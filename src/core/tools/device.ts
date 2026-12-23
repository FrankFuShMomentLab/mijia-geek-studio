/**
 * Core - 设备工具
 */

import fs from 'node:fs';
import path from 'node:path';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { GatewayClient } from '../gateway/client';
import { resolveStudioDataDir } from '../paths';
import { getDeviceList, getDeviceListFor } from './gatewayCache';
import type {
    Device,
    DeviceInfo,
    MiotActionCapability,
    MiotEventCapability,
    MiotPropertyCapability,
    MiotValueListItem,
    MiotValueRange,
} from '../types/device';
import type { ToolResponse } from '../types';

interface MiotSpecProperty {
    iid: number;
    description: string;
    format: string;
    unit?: string;
    access?: string[];
    'value-range'?: unknown;
    'value-list'?: unknown;
}

interface MiotSpecService {
    iid: number;
    description: string;
    properties?: MiotSpecProperty[];
    events?: Array<{ iid: number; description: string; arguments?: number[] }>;
    actions?: Array<{ iid: number; description: string; in?: number[] }>;
}

interface MiotSpec {
    services?: MiotSpecService[];
}

function normalizeRange(value: unknown): MiotValueRange | undefined {
    if (!Array.isArray(value) || value.length !== 3 || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
        return undefined;
    }
    return { min: value[0], max: value[1], step: value[2] };
}

function normalizeList(value: unknown): MiotValueListItem[] | undefined {
    if (!Array.isArray(value) || !value.every((item) => {
        if (!item || typeof item !== 'object') return false;
        const entry = item as Record<string, unknown>;
        return (typeof entry.value === 'string' || typeof entry.value === 'number' || typeof entry.value === 'boolean') && typeof entry.description === 'string';
    })) {
        return undefined;
    }
    return value.map((item) => {
        const entry = item as { value: string | number | boolean; description: string };
        return { value: entry.value, description: entry.description };
    });
}

function propertyCapability(siid: number, serviceDescription: string, property: MiotSpecProperty): MiotPropertyCapability {
    return {
        siid,
        piid: property.iid,
        desc: `${serviceDescription}-${property.description}`,
        dtype: property.format,
        access: property.access || [],
        ...(property.unit ? { unit: property.unit } : {}),
        ...(normalizeRange(property['value-range']) ? { range: normalizeRange(property['value-range']) } : {}),
        ...(normalizeList(property['value-list']) ? { list: normalizeList(property['value-list']) } : {}),
    };
}

export function normalizeMiotSpec(spec: MiotSpec): Pick<DeviceInfo, 'properties' | 'events' | 'triggers' | 'actions' | 'readable'> {
    if (!Array.isArray(spec.services) || spec.services.length === 0) {
        throw new Error('MIOT Spec does not contain services');
    }

    const properties: MiotPropertyCapability[] = [];
    const events: MiotEventCapability[] = [];
    const actionCapabilities: MiotActionCapability[] = [];
    const triggers: NonNullable<DeviceInfo['triggers']> = [];
    const actions: NonNullable<DeviceInfo['actions']> = [];
    const readable: NonNullable<DeviceInfo['readable']> = [];

    for (const service of spec.services) {
        const serviceProperties = (service.properties || []).map((property) => propertyCapability(service.iid, service.description, property));
        properties.push(...serviceProperties);

        for (const property of serviceProperties) {
            const legacy = {
                siid: property.siid,
                piid: property.piid,
                desc: property.desc,
                dtype: property.dtype,
                range: property.range,
                list: property.list,
            };
            if (property.access.includes('notify')) triggers.push({ ...legacy, type: 'prop' });
            if (property.access.includes('write')) actions.push({ ...legacy, type: 'prop' });
            if (property.access.includes('read')) readable.push({ ...legacy, unit: property.unit });
        }

        for (const event of service.events || []) {
            const argumentsList = (event.arguments || []).map((piid) => {
                const property = serviceProperties.find((candidate) => candidate.piid === piid);
                return property || {
                    siid: service.iid,
                    piid,
                    desc: `Property ${piid}`,
                    dtype: 'unknown',
                    access: [],
                };
            });
            const capability: MiotEventCapability = {
                siid: service.iid,
                eiid: event.iid,
                desc: `${service.description}-${event.description}`,
                arguments: argumentsList,
            };
            events.push(capability);
            triggers.push({
                siid: capability.siid,
                eiid: capability.eiid,
                desc: capability.desc,
                type: 'event',
                ...(capability.arguments.length > 0 ? { arguments: capability.arguments } : {}),
            });
        }

        for (const action of service.actions || []) {
            const inputs = (action.in || []).map((piid) => serviceProperties.find((property) => property.piid === piid) || {
                siid: service.iid,
                piid,
                desc: `Property ${piid}`,
                dtype: 'unknown',
                access: [],
            });
            const capability: MiotActionCapability = {
                siid: service.iid,
                aiid: action.iid,
                desc: `${service.description}-${action.description}`,
                in: inputs,
            };
            actionCapabilities.push(capability);
            actions.push({
                siid: capability.siid,
                aiid: capability.aiid,
                desc: capability.desc,
                type: 'action',
                in: capability.in,
            });
        }
    }

    return { properties, events, triggers, actions, readable };
}

// ==================== MIOT Spec 缓存与纠偏覆盖 ====================

const MIOT_SPEC_TIMEOUT_MS = 8000;

export type NormalizedSpec = Pick<DeviceInfo, 'properties' | 'events' | 'triggers' | 'actions' | 'readable'>;

export interface SpecOverrideEntry {
    properties?: MiotPropertyCapability[];
    events?: MiotEventCapability[];
    actions?: MiotActionCapability[];
}

export interface SpecOverridesFile {
    byUrn?: Record<string, SpecOverrideEntry>;
    byDid?: Record<string, SpecOverrideEntry>;
}

/** 进程内缓存：按 URN 保存进行中的 Promise，并发调用共享同一次请求 */
const miotSpecCache = new Map<string, Promise<NormalizedSpec>>();

function safeUrnFilename(urn: string): string {
    return urn.replace(/[^a-zA-Z0-9._-]/g, '_') + '.json';
}

function getSpecCacheDir(): string | null {
    // 单测期间除非显式指定 MIJIA_SPEC_CACHE_DIR，否则不读写工作区磁盘缓存
    if (process.env.MIJIA_SPEC_CACHE_DIR) return path.resolve(process.env.MIJIA_SPEC_CACHE_DIR);
    if (process.env.NODE_TEST_CONTEXT) return null;
    return path.join(resolveStudioDataDir(), 'miot-specs');
}

function getSpecOverridesPath(): string | null {
    if (process.env.MIJIA_SPEC_OVERRIDES_PATH) return path.resolve(process.env.MIJIA_SPEC_OVERRIDES_PATH);
    if (process.env.NODE_TEST_CONTEXT) return null;
    return path.join(resolveStudioDataDir(), 'spec-overrides.json');
}

export function loadSpecOverrides(overridesPath: string | null = getSpecOverridesPath()): SpecOverridesFile {
    if (!overridesPath) return {};
    try {
        if (!fs.existsSync(overridesPath)) {
            fs.mkdirSync(path.dirname(overridesPath), { recursive: true });
            const template = {
                _comment: '按设备 URN 或 did 覆写/补充 MIoT Spec 属性、量程与枚举',
                byUrn: {},
                byDid: {},
            };
            fs.writeFileSync(overridesPath, JSON.stringify(template, null, 2), 'utf8');
            return {};
        }
        return JSON.parse(fs.readFileSync(overridesPath, 'utf8')) as SpecOverridesFile;
    } catch {
        return {};
    }
}

export function applySpecOverride(spec: NormalizedSpec, override?: SpecOverrideEntry): NormalizedSpec {
    if (!override) return spec;
    const properties = structuredClone(spec.properties || []);
    const events = structuredClone(spec.events || []);
    let triggers = structuredClone(spec.triggers || []);
    let actions = structuredClone(spec.actions || []);
    let readable = structuredClone(spec.readable || []);

    if (override.properties) {
        for (const patch of override.properties) {
            const idx = properties.findIndex((p) => p.siid === patch.siid && p.piid === patch.piid);
            const merged: MiotPropertyCapability = idx >= 0
                ? { ...properties[idx], ...patch }
                : { ...patch };
            if (idx >= 0) properties[idx] = merged;
            else properties.push(merged);

            // 同步更新 triggers / actions / readable 投影
            triggers = triggers.filter((t) => !(t.type === 'prop' && t.siid === merged.siid && t.piid === merged.piid));
            actions = actions.filter((a) => !(a.type === 'prop' && a.siid === merged.siid && a.piid === merged.piid));
            readable = readable.filter((r) => !(r.siid === merged.siid && r.piid === merged.piid));

            const legacy = {
                siid: merged.siid,
                piid: merged.piid,
                desc: merged.desc,
                dtype: merged.dtype,
                range: merged.range,
                list: merged.list,
            };
            if (merged.access.includes('notify')) triggers.push({ ...legacy, type: 'prop' });
            if (merged.access.includes('write')) actions.push({ ...legacy, type: 'prop' });
            if (merged.access.includes('read')) readable.push({ ...legacy, unit: merged.unit });
        }
    }

    if (override.events) {
        for (const ev of override.events) {
            const idx = events.findIndex((e) => e.siid === ev.siid && e.eiid === ev.eiid);
            if (idx >= 0) events[idx] = ev;
            else events.push(ev);
            triggers = triggers.filter((t) => !(t.type === 'event' && t.siid === ev.siid && t.eiid === ev.eiid));
            triggers.push({
                siid: ev.siid,
                eiid: ev.eiid,
                desc: ev.desc,
                type: 'event',
                ...(ev.arguments.length > 0 ? { arguments: ev.arguments } : {}),
            });
        }
    }

    if (override.actions) {
        for (const act of override.actions) {
            actions = actions.filter((a) => !(a.type === 'action' && a.siid === act.siid && a.aiid === act.aiid));
            actions.push({
                siid: act.siid,
                aiid: act.aiid,
                desc: act.desc,
                type: 'action',
                in: act.in,
            });
        }
    }

    return { properties, events, triggers, actions, readable };
}

function readCachedSpecFromDisk(urn: string): NormalizedSpec | null {
    const cacheDir = getSpecCacheDir();
    if (!cacheDir) return null;
    const filePath = path.join(cacheDir, safeUrnFilename(urn));
    try {
        if (!fs.existsSync(filePath)) return null;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as NormalizedSpec;
        if (Array.isArray(parsed.properties)) return parsed;
    } catch {
        // ignore corrupt cache file
    }
    return null;
}

function writeCachedSpecToDisk(urn: string, spec: NormalizedSpec): void {
    const cacheDir = getSpecCacheDir();
    if (!cacheDir) return;
    try {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(path.join(cacheDir, safeUrnFilename(urn)), JSON.stringify(spec, null, 2), 'utf8');
    } catch {
        // disk write failure should not break spec lookup
    }
}

async function fetchRemoteMiotSpec(urn: string): Promise<MiotSpec> {
    const url = `https://miot-spec.org/miot-spec-v2/instance?type=${encodeURIComponent(urn)}`;
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(MIOT_SPEC_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as MiotSpec;
    } catch (directError) {
        const proxyUrl = process.env.MIOT_SPEC_PROXY?.trim();
        if (!proxyUrl) throw directError;
        const dispatcher = new ProxyAgent(proxyUrl);
        try {
            const response = await undiciFetch(url, {
                dispatcher,
                signal: AbortSignal.timeout(MIOT_SPEC_TIMEOUT_MS),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return (await response.json()) as MiotSpec;
        } finally {
            await dispatcher.close().catch(() => undefined);
        }
    }
}

/**
 * 拉取并规范化 MIOT Spec：内存缓存 -> 本地磁盘缓存 -> 公网直连/代理兜底 -> 叠加 spec-overrides.json。
 */
export async function fetchMiotSpec(urn: string): Promise<NormalizedSpec> {
    const overrides = loadSpecOverrides();
    const cached = miotSpecCache.get(urn);
    if (cached) return applySpecOverride(await cached, overrides.byUrn?.[urn]);

    const pending = (async () => {
        const disk = readCachedSpecFromDisk(urn);
        if (disk) return disk;
        const raw = await fetchRemoteMiotSpec(urn);
        const normalized = normalizeMiotSpec(raw);
        writeCachedSpecToDisk(urn, normalized);
        return normalized;
    })();
    miotSpecCache.set(urn, pending);
    pending.catch(() => {
        if (miotSpecCache.get(urn) === pending) miotSpecCache.delete(urn);
    });
    return applySpecOverride(await pending, overrides.byUrn?.[urn]);
}

/** 清空 MIOT Spec 缓存（测试用） */
export function clearMiotSpecCache(): void {
    miotSpecCache.clear();
}

export async function getDevices(gateway: GatewayClient): Promise<ToolResponse<Device[]>> {
    try {
        const devList = await getDeviceList(gateway);
        const devices: Device[] = Object.entries(devList).map(([did, device]) => ({
            did,
            name: device.name,
            modelName: device.modelName,
            online: device.online,
            roomName: device.roomName,
        }));
        return { success: true, data: devices };
    } catch (error) {
        return { success: false, error: `获取设备列表失败: ${error}` };
    }
}

export async function getDevice(gateway: GatewayClient, dids: string[]): Promise<ToolResponse<DeviceInfo[]>> {
    try {
        // 走设备表缓存；有 did 未命中时自动强制刷新一次
        const devList = await getDeviceListFor(gateway, dids);

        // 不同 URN 并行拉取，相同 URN 只请求一次
        const urns = [...new Set(dids.map((did) => devList[did]?.urn).filter((urn): urn is string => Boolean(urn)))];
        type SpecResult = { spec: ReturnType<typeof normalizeMiotSpec> } | { error: string };
        const specResults = new Map<string, SpecResult>(await Promise.all(urns.map(async (urn): Promise<[string, SpecResult]> => {
            try {
                return [urn, { spec: await fetchMiotSpec(urn) }];
            } catch (e) {
                return [urn, { error: e instanceof Error && e.message.startsWith('HTTP ') ? e.message : String(e) }];
            }
        })));

        const overrides = loadSpecOverrides();
        const results: DeviceInfo[] = [];
        for (const did of dids) {
            const device = devList[did];
            if (!device) {
                results.push({ did, found: false, name: '', model: '', modelName: '', online: false, roomName: '', urn: '' });
                continue;
            }

            const info: DeviceInfo = {
                did,
                found: true,
                name: device.name,
                model: device.model,
                modelName: device.modelName,
                online: device.online,
                roomName: device.roomName,
                urn: device.urn,
            };

            if (device.urn) {
                const spec = specResults.get(device.urn);
                if (spec && 'spec' in spec) {
                    const merged = applySpecOverride(spec.spec, overrides.byDid?.[did]);
                    Object.assign(info, structuredClone(merged));
                } else if (spec) {
                    info.specError = spec.error;
                }
            }

            results.push(info);
        }

        return { success: true, data: results };
    } catch (error) {
        return { success: false, error: `获取设备信息失败: ${error}` };
    }
}
