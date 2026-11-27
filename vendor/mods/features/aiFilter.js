// Channel-level community lists, not a claim about every video or an AI detector.
// Data attribution and source behavior: docs/ai-filter-sources.md.
import { configRead } from '../config.js';

export const AI_LIST_URLS = Object.freeze({
    block: 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_blocklist.txt',
    warn: 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_warnlist.txt'
});
const LIST_TTL = 4 * 60 * 60 * 1000;
const RETRY_DELAY = 5 * 60 * 1000;
const LOOKUP_TTL = 7 * 24 * 60 * 60 * 1000;
const NEGATIVE_TTL = 60 * 60 * 1000;
const MAX_LIST_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 400;
const LOOKUP_CACHE_KEY = 'mutube.aiFilter.metadata.v1';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

export function normalizeAIHandle(value) {
    if (typeof value !== 'string') return null;
    let handle = value.trim();
    if (/^https?:\/\//i.test(handle)) {
        const match = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(\@[^/?#]+)(?:[/?#]|$)/i.exec(handle);
        if (!match) return null;
        handle = match[1];
    } else if (handle.startsWith('/@')) {
        handle = handle.split(/[/?#]/)[1];
    }
    try { handle = decodeURIComponent(handle); } catch (_) { return null; }
    if (!handle.startsWith('@') || handle.length < 3 || handle.length > 101
            || /[\s/?#@:< >"\\\x00-\x1f]/.test(handle.slice(1))) return null;
    if (typeof handle.normalize === 'function') handle = handle.normalize('NFC');
    return handle.toLowerCase();
}

export function parseAIList(text) {
    if (typeof text !== 'string' || !text.length || text.length > MAX_LIST_BYTES) {
        throw new Error('Invalid AiSList size');
    }
    const result = new Set();
    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('!')) continue;
        if (CHANNEL_ID.test(line)) result.add(line);
        else if (line.startsWith('@')) {
            const handle = normalizeAIHandle(line);
            if (handle) result.add(handle);
        }
    }
    // HTML/error bodies and empty responses must not replace the last good copy.
    if (!result.size) throw new Error('AiSList contains no channel identifiers');
    return result;
}

export function normalizeAIFilterMode(value) {
    return value === 'block' || value === 'block+warn' ? value : 'off';
}

export function channelIdentityFromTile(item) {
    const tile = item?.tileRenderer;
    const lockup = item?.lockupViewModel;
    if ((!tile || tile.style !== 'TILE_STYLE_YTLR_DEFAULT')
            && (!lockup || lockup.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO')) return null;
    const renderer = tile || lockup;
    const watch = tile?.onSelectCommand?.watchEndpoint
        || lockup?.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint;
    const id = watch?.videoId || renderer.contentId;
    if (!VIDEO_ID.test(id || '')) return null;
    const handles = new Set();
    const channels = new Set();
    const remember = value => {
        if (CHANNEL_ID.test(value || '')) channels.add(value);
        const handle = normalizeAIHandle(value);
        if (handle) handles.add(handle);
    };
    remember(renderer.channelId);
    remember(renderer.channelHandle);
    // Read semantic owner metadata only; never guess from titles/display names,
    // thumbnails, arbitrary @mentions, or copied context-menu video objects.
    let budget = 160;
    const walk = (node, depth) => {
        if (!node || typeof node !== 'object' || depth > 12 || --budget < 0) return;
        if (node.browseEndpoint) {
            remember(node.browseEndpoint.browseId);
            remember(node.browseEndpoint.canonicalBaseUrl);
        }
        remember(node.commandMetadata?.webCommandMetadata?.url);
        remember(node.urlEndpoint?.url);
        for (const key of Object.keys(node)) {
            if (!['onLongPress', 'onLongPressCommand', 'title', 'thumbnail', 'thumbnails', 'image'].includes(key)) {
                const value = node[key];
                if (value && typeof value === 'object') walk(value, depth + 1);
            }
        }
    };
    for (const owner of [renderer.metadata, renderer.shortBylineText,
        renderer.longBylineText, renderer.ownerText, renderer.byline]) walk(owner, 0);
    if (handles.size > 1 || channels.size > 1) return null;
    return {videoId: id, handle: handles.values().next().value || null,
        channelId: channels.values().next().value || null};
}

export function createAIFilter(options = {}) {
    const readMode = options.readMode || (() => configRead('aiFilterMode'));
    const now = options.now || Date.now;
    const later = options.schedule || ((callback, delay) => setTimeout(callback, delay));
    const cancel = options.cancel || (handle => clearTimeout(handle));
    const fetcher = options.fetcher || ((url, init) => fetch(url, init));
    const storage = options.storage || (() => {
        try { return window.localStorage; } catch (_) { return null; }
    })();
    const listeners = new Set();
    const states = {block: {entries: new Set(), fetchedAt: 0, retryAt: 0},
        warn: {entries: new Set(), fetchedAt: 0, retryAt: 0}};
    const metadata = new Map();
    const pending = new Set();
    const queue = [];
    let loaded = false;
    let active = 0;
    let listRefresh = null;
    let pumpTimer = null;
    let nextLookup = 0;
    let hourStart = 0;
    let hourlyLookups = 0;
    let notifyTimer = null;
    const mode = () => normalizeAIFilterMode(readMode());
    const storeGet = key => { try { return storage?.getItem(key); } catch (_) { return null; } };
    const storeSet = (key, value) => { try { storage?.setItem(key, value); } catch (_) {} };
    const notify = () => {
        if (notifyTimer !== null || mode() === 'off') return;
        notifyTimer = later(() => {
            notifyTimer = null;
            if (mode() === 'off') return;
            for (const callback of listeners) { try { callback(); } catch (_) {} }
        }, 100);
    };
    const freshTimestamp = time => typeof time === 'number' && Number.isFinite(time)
        && time > 0 && time <= now() + 60000;
    const load = () => {
        if (loaded) return;
        loaded = true;
        for (const kind of ['block', 'warn']) {
            try {
                const raw = storeGet('mutube.aiFilter.' + kind + '.v1');
                if (!raw || raw.length > MAX_LIST_BYTES + 1024) continue;
                const cached = JSON.parse(raw);
                if (cached.schema !== 1 || cached.source !== AI_LIST_URLS[kind]
                        || !freshTimestamp(cached.fetchedAt)) continue;
                states[kind].entries = parseAIList(cached.text);
                states[kind].fetchedAt = cached.fetchedAt;
            } catch (_) {}
        }
        try {
            const raw = storeGet(LOOKUP_CACHE_KEY);
            if (!raw || raw.length > 150000) return;
            const cached = JSON.parse(raw);
            if (cached.schema !== 1 || !Array.isArray(cached.entries)) return;
            for (const row of cached.entries.slice(-MAX_CACHE_ENTRIES)) {
                if (!Array.isArray(row) || row.length !== 3) continue;
                const [key, handle, fetchedAt] = row;
                if ((!VIDEO_ID.test(key) && !CHANNEL_ID.test(key)) || !freshTimestamp(fetchedAt)
                        || (handle !== null && normalizeAIHandle(handle) !== handle)) continue;
                if (now() - fetchedAt < (handle ? LOOKUP_TTL : NEGATIVE_TTL)) {
                    metadata.set(key, {handle, fetchedAt});
                }
            }
        } catch (_) {}
    };
    const saveMetadata = () => {
        while (metadata.size > MAX_CACHE_ENTRIES) metadata.delete(metadata.keys().next().value);
        storeSet(LOOKUP_CACHE_KEY, JSON.stringify({schema: 1,
            entries: Array.from(metadata, ([key, value]) => [key, value.handle, value.fetchedAt])}));
    };
    const request = (url, maxBytes) => new Promise((resolve, reject) => {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = later(() => {
            controller?.abort();
            reject(new Error('AI filter request timed out'));
        }, 15000);
        Promise.resolve().then(() => fetcher(url, {method: 'GET', credentials: 'omit',
            referrerPolicy: 'no-referrer', ...(controller ? {signal: controller.signal} : {})}))
            .then(response => {
                if (!response.ok || Number(response.headers?.get('content-length')) > maxBytes) {
                    throw new Error('AI filter request failed');
                }
                return response.text();
            }).then(text => {
                if (typeof text !== 'string' || text.length > maxBytes) throw new Error('AI filter response too large');
                return text;
            }).then(resolve, reject).finally(() => cancel(timer));
    });
    const matches = (identity, selectedMode = mode()) => {
        if (!identity || selectedMode === 'off') return false;
        const keys = [identity.handle, identity.channelId].filter(Boolean);
        return keys.some(key => states.block.entries.has(key)
            || (selectedMode === 'block+warn' && states.warn.entries.has(key)));
    };
    function refresh() {
        if (mode() === 'off') return Promise.resolve(false);
        load();
        if (listRefresh) return listRefresh;
        const kinds = mode() === 'block+warn' ? ['block', 'warn'] : ['block'];
        const tasks = kinds.filter(kind => now() >= states[kind].retryAt
            && (!states[kind].fetchedAt || now() - states[kind].fetchedAt >= LIST_TTL));
        if (!tasks.length) return Promise.resolve(false);
        listRefresh = Promise.all(tasks.map(kind => request(AI_LIST_URLS[kind], MAX_LIST_BYTES).then(text => {
            const entries = parseAIList(text);
            const old = states[kind].entries;
            const changed = entries.size !== old.size || Array.from(entries).some(entry => !old.has(entry));
            states[kind] = {entries, fetchedAt: now(), retryAt: 0};
            storeSet('mutube.aiFilter.' + kind + '.v1', JSON.stringify({schema: 1,
                source: AI_LIST_URLS[kind], fetchedAt: now(), text}));
            if (changed) notify();
            return changed;
        }).catch(() => { states[kind].retryAt = now() + RETRY_DELAY; return false; })))
            .then(results => results.some(Boolean)).finally(() => { listRefresh = null; });
        return listRefresh;
    }
    const lookupCached = identity => {
        for (const key of [identity.channelId, identity.videoId]) {
            const cached = key && metadata.get(key);
            if (cached && now() - cached.fetchedAt < (cached.handle ? LOOKUP_TTL : NEGATIVE_TTL)) return cached;
        }
        return null;
    };
    function pump() {
        pumpTimer = null;
        if (mode() === 'off') { queue.length = 0; pending.clear(); return; }
        if (!queue.length || active >= 2) return;
        if (now() - hourStart >= 60 * 60 * 1000) { hourStart = now(); hourlyLookups = 0; }
        if (hourlyLookups >= 120) {
            pumpTimer = later(pump, Math.max(500, hourStart + 60 * 60 * 1000 - now()));
            return;
        }
        if (now() < nextLookup) { pumpTimer = later(pump, nextLookup - now()); return; }
        const identity = queue.shift();
        const key = identity.channelId || identity.videoId;
        active++;
        hourlyLookups++;
        nextLookup = now() + 500;
        const url = 'https://www.youtube.com/oembed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + identity.videoId) + '&format=json';
        request(url, 64000).then(text => {
            const body = JSON.parse(text);
            const handle = normalizeAIHandle(body?.author_url);
            if (body?.type !== 'video' || !handle) throw new Error('No canonical channel handle');
            const record = {handle, fetchedAt: now()};
            metadata.set(identity.videoId, record);
            if (identity.channelId) metadata.set(identity.channelId, record);
            saveMetadata();
            if (matches({handle, channelId: identity.channelId})) notify();
        }).catch(() => {
            // Negative results are per video: one unavailable upload must not
            // make every other video from its channel unresolvable for an hour.
            metadata.set(identity.videoId, {handle: null, fetchedAt: now()});
            saveMetadata();
        }).finally(() => {
            pending.delete(key);
            active--;
            if (pumpTimer === null && queue.length) pumpTimer = later(pump, Math.max(0, nextLookup - now()));
        });
        if (queue.length && active < 2) pumpTimer = later(pump, 500);
    }
    const hide = data => {
        if (mode() === 'off') return false;
        load();
        refresh();
        const identity = data && typeof data === 'object' && !data.tileRenderer && !data.lockupViewModel
                && ('videoId' in data || 'handle' in data || 'channelId' in data)
            ? {videoId: VIDEO_ID.test(data.videoId) ? data.videoId : null,
                handle: normalizeAIHandle(data.handle), channelId: CHANNEL_ID.test(data.channelId || '') ? data.channelId : null}
            : channelIdentityFromTile(data);
        if (!identity) return false;
        const cached = lookupCached(identity);
        if (!identity.handle && cached?.handle) identity.handle = cached.handle;
        if (matches(identity)) return true;
        if (!identity.handle && identity.videoId && !cached && queue.length < 64) {
            const key = identity.channelId || identity.videoId;
            if (!pending.has(key)) {
                pending.add(key);
                queue.push(identity);
                if (pumpTimer === null) pumpTimer = later(pump, 0);
            }
        }
        return false;
    };
    return {
        mode, shouldHideAIChannel: hide,
        filterAIItems: items => Array.isArray(items) && mode() !== 'off' ? items.filter(item => !hide(item)) : items,
        refresh,
        subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); },
        status: () => ({mode: mode(), blockCount: states.block.entries.size, warnCount: states.warn.entries.size,
            pendingLookups: queue.length + active, metadataEntries: metadata.size})
    };
}

let shared;
const current = () => shared || (shared = createAIFilter());
export const aiFilterMode = () => current().mode();
export const shouldHideAIChannel = data => current().shouldHideAIChannel(data);
export const filterAIItems = items => current().filterAIItems(items);
export const subscribeAIChanges = callback => current().subscribe(callback);
export const refreshAILists = () => current().refresh();
