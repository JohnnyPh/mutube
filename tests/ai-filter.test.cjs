const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const file = path.resolve(__dirname, '../vendor/mods/features/aiFilter.js');
const source = fs.readFileSync(file, 'utf8').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const context = {configRead: () => 'off', setTimeout, clearTimeout, console, AbortController};
vm.createContext(context);
vm.runInContext(source + '\nthis.api = {createAIFilter, parseAIList, normalizeAIHandle, channelIdentityFromTile, normalizeAIFilterMode, AI_LIST_URLS};', context);
const {createAIFilter, parseAIList, normalizeAIHandle, channelIdentityFromTile, AI_LIST_URLS} = context.api;
const video = (id = 'jNQXAC9IVRw', handle, channelId) => ({tileRenderer: {
    style: 'TILE_STYLE_YTLR_DEFAULT', contentId: id,
    onSelectCommand: {watchEndpoint: {videoId: id}},
    metadata: {tileMetadataRenderer: {lines: [{lineRenderer: {items: [{lineItemRenderer: {
        text: {runs: [{text: 'Display name is not an identifier', navigationEndpoint: {
            browseEndpoint: {browseId: channelId, canonicalBaseUrl: handle && '/' + handle}
        }}]}
    }}]}}]}}
}});
const reply = (text, ok = true) => ({ok, headers: {get: () => null}, text: async () => text});
const turn = () => new Promise(resolve => setImmediate(resolve));
function env(initialMode = 'block', initialStorage = {}, responder) {
    let clock = 1000000000;
    let mode = initialMode;
    let seq = 0;
    const tasks = new Map();
    const saved = {...initialStorage};
    const calls = [];
    const f = createAIFilter({readMode: () => mode, now: () => clock,
        schedule: (callback, delay) => { const id = ++seq; tasks.set(id, {at: clock + delay, callback}); return id; },
        cancel: id => tasks.delete(id), storage: {getItem: key => saved[key] || null, setItem: (key, value) => {saved[key] = value;}},
        fetcher: async (url, init) => {
            calls.push({url, init});
            if (responder) return responder(url, init);
            if (url === AI_LIST_URLS.block) return reply('! AiSList high confidence\n@blocked\n@jawed\n');
            if (url === AI_LIST_URLS.warn) return reply('! AiSList medium confidence\n@suspected\n');
            return reply(JSON.stringify({type: 'video', author_url: 'https://www.youtube.com/@jawed'}));
        }});
    return {f, saved, calls, mode: value => {mode = value;},
        advance: async ms => {
            const end = clock + ms;
            for (let count = 0; count < 1000; count++) {
                const next = [...tasks.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
                if (!next) break;
                tasks.delete(next[0]); clock = next[1].at; next[1].callback(); await turn();
            }
            clock = end; await turn();
        }};
}
function cache(kind, text, time = 1000000000) {
    return JSON.stringify({schema: 1, source: AI_LIST_URLS[kind], fetchedAt: time, text});
}

test('parse lists as canonical channel identifiers, ignoring comments, duplicates and error text', () => {
    const list = parseAIList('\uFEFF! heading\r\n@BlOcKeD\n@blocked\nUCabcdefghijklmnopqrstuv\nnot-an-id\n');
    assert.deepEqual([...list], ['@blocked', 'UCabcdefghijklmnopqrstuv']);
    for (const bad of ['', '<html>error</html>', '! empty list', 'x'.repeat(2 * 1024 * 1024 + 1)]) assert.throws(() => parseAIList(bad));
    assert.equal(normalizeAIHandle('https://www.youtube.com/@Jawed/videos?x=1'), '@jawed');
    assert.equal(normalizeAIHandle('/@caf%C3%A9'), '@café');
    for (const bad of ['Display name', 'https://evil.example/@jawed', 'https://youtube.com.evil/@jawed', '@bad/name', '@@bad', '@bad%ZZ']) assert.equal(normalizeAIHandle(bad), null);
});

test('identity extracts canonical owner endpoints only and fails open on ambiguity or non-video rows', () => {
    const item = video('jNQXAC9IVRw', '@Jawed', 'UCabcdefghijklmnopqrstuv');
    assert.deepEqual(JSON.parse(JSON.stringify(channelIdentityFromTile(item))), {videoId: 'jNQXAC9IVRw', handle: '@jawed', channelId: 'UCabcdefghijklmnopqrstuv'});
    const mentioned = video();
    mentioned.tileRenderer.metadata.tileMetadataRenderer.title = {simpleText: '@blocked AI generated'};
    assert.equal(channelIdentityFromTile(mentioned).handle, null);
    mentioned.tileRenderer.metadata.extra = {navigationEndpoint: {browseEndpoint: {canonicalBaseUrl: '/@first'}}};
    mentioned.tileRenderer.metadata.other = {navigationEndpoint: {browseEndpoint: {canonicalBaseUrl: '/@second'}}};
    assert.equal(channelIdentityFromTile(mentioned), null);
    assert.equal(channelIdentityFromTile({guideEntryRenderer: {}}), null);
    assert.equal(channelIdentityFromTile({tileRenderer: {contentId: 'a_playlist'}}), null);
    const lockup = {lockupViewModel: {contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', contentId: 'jNQXAC9IVRw', metadata: {
        lockupMetadataViewModel: {metadata: {contentMetadataViewModel: {metadataRows: [{metadataParts: [{text: {commandRuns: [{onTap: {innertubeCommand: {browseEndpoint: {canonicalBaseUrl: '/@jawed'}}}}]}}]}]}}}
    }}};
    assert.equal(channelIdentityFromTile(lockup).handle, '@jawed');
});

test('off makes no requests or cache writes; modes distinguish reviewed blocklist from warnlist', async () => {
    const e = env('off');
    const items = [video('jNQXAC9IVRw', '@blocked'), video('aNQXAC9IVRw', '@suspected')];
    assert.strictEqual(e.f.filterAIItems(items), items);
    await e.f.refresh(); await e.advance(1000);
    assert.equal(e.calls.length, 0); assert.deepEqual(e.saved, {});
    e.mode('block'); await e.f.refresh();
    assert.equal(e.f.shouldHideAIChannel(items[0]), true);
    assert.equal(e.f.shouldHideAIChannel(items[1]), false);
    e.mode('block+warn'); await e.f.refresh();
    assert.equal(e.f.shouldHideAIChannel(items[1]), true);
    assert.deepEqual(e.calls.map(c => c.url), [AI_LIST_URLS.block, AI_LIST_URLS.warn]);
    assert.ok(e.calls.every(c => c.init.method === 'GET' && c.init.credentials === 'omit'));
});

test('identity literals match canonical handles or channel IDs without requiring a video lookup', async () => {
    const uc = 'UCabcdefghijklmnopqrstuv';
    const e = env('block', {}, async () => reply('@blocked\n' + uc));
    await e.f.refresh();
    assert.equal(e.f.shouldHideAIChannel({handle: '@BLOCKED'}), true);
    assert.equal(e.f.shouldHideAIChannel({channelId: uc}), true);
    assert.equal(e.f.shouldHideAIChannel({handle: 'Display name'}), false);
    await e.advance(1000); assert.equal(e.calls.length, 1);
});

test('stale cache remains useful offline and one failed list never replaces the other last-good copy', async () => {
    const old = 1000000000 - 5 * 60 * 60 * 1000;
    const storage = {'mutube.aiFilter.block.v1': cache('block', '@oldblock', old), 'mutube.aiFilter.warn.v1': cache('warn', '@oldwarn', old)};
    const e = env('block+warn', storage, async url => {
        if (url === AI_LIST_URLS.block) throw Error('offline');
        return reply('@newwarn');
    });
    await e.f.refresh();
    assert.equal(e.f.shouldHideAIChannel(video('jNQXAC9IVRw', '@oldblock')), true);
    assert.equal(e.f.shouldHideAIChannel(video('aNQXAC9IVRw', '@oldwarn')), false);
    assert.equal(e.f.shouldHideAIChannel(video('bNQXAC9IVRw', '@newwarn')), true);
    assert.equal(e.saved['mutube.aiFilter.block.v1'], storage['mutube.aiFilter.block.v1']);
    const count = e.calls.length;
    for (let n = 0; n < 20; n++) e.f.shouldHideAIChannel(video('jNQXAC9IVRw', '@oldblock'));
    await turn(); assert.equal(e.calls.length, count, 'failed downloads must back off');
});

test('network HTML/empty data and storage failures preserve valid cached lists', async () => {
    const e = env('block', {'mutube.aiFilter.block.v1': cache('block', '@blocked', 1)}, async () => reply('<html>Error</html>'));
    await e.f.refresh();
    assert.equal(e.f.shouldHideAIChannel(video('jNQXAC9IVRw', '@blocked')), true);
    assert.equal(e.f.shouldHideAIChannel(video('aNQXAC9IVRw', '@unlisted')), false);
    const f = createAIFilter({readMode: () => 'block', storage: {getItem() {throw Error('disabled');}, setItem() {throw Error('quota');}}, fetcher: async () => reply('@blocked')});
    await f.refresh(); assert.equal(f.shouldHideAIChannel(video('jNQXAC9IVRw', '@blocked')), true);
});

test('cold list availability notifies asynchronously once; repeated unchanged refresh does not notify again', async () => {
    const e = env('block'); let changes = 0;
    const unsubscribe = e.f.subscribe(() => changes++);
    assert.equal(e.f.shouldHideAIChannel(video('jNQXAC9IVRw', '@blocked')), false);
    await e.f.refresh(); assert.equal(changes, 0);
    await e.advance(100); assert.equal(changes, 1);
    await e.advance(4 * 60 * 60 * 1000); await e.f.refresh(); await e.advance(100);
    assert.equal(changes, 1);
    unsubscribe();
});

test('oEmbed resolves missing handles lazily with channel deduplication and survives a restart via bounded cache', async () => {
    const uc = 'UCabcdefghijklmnopqrstuv';
    const e = env('block'); await e.f.refresh();
    let changes = 0; e.f.subscribe(() => changes++);
    const a = video('jNQXAC9IVRw', undefined, uc), b = video('aNQXAC9IVRw', undefined, uc);
    assert.equal(e.f.shouldHideAIChannel(a), false);
    assert.equal(e.f.shouldHideAIChannel(b), false);
    await e.advance(1000);
    const lookups = e.calls.filter(c => c.url.startsWith('https://www.youtube.com/oembed?'));
    assert.equal(lookups.length, 1);
    assert.equal(e.f.shouldHideAIChannel(a), true);
    assert.equal(e.f.shouldHideAIChannel(b), true);
    assert.equal(changes, 1);
    const restarted = env('block', e.saved);
    assert.equal(restarted.f.shouldHideAIChannel(b), true);
    await restarted.advance(1000); assert.equal(restarted.calls.length, 0);
});

test('unavailable oEmbed fails open and caches only that video; untrusted author URLs never become matches', async () => {
    const uc = 'UCabcdefghijklmnopqrstuv';
    const e = env('block', {}, async url => url === AI_LIST_URLS.block ? reply('@blocked') : reply(JSON.stringify({type: 'video', author_url: 'https://evil.example/@blocked'})));
    await e.f.refresh(); const item = video('jNQXAC9IVRw', undefined, uc);
    e.f.shouldHideAIChannel(item); await e.advance(1000);
    assert.equal(e.f.shouldHideAIChannel(item), false);
    await e.advance(1000); assert.equal(e.calls.length, 2);
    e.f.shouldHideAIChannel(video('aNQXAC9IVRw', undefined, uc)); await e.advance(1000);
    assert.equal(e.calls.length, 3, 'another upload may resolve the channel despite one unavailable video');
});

test('lookup queue is capped and disabling stops queued metadata requests', async () => {
    const e = env('block'); await e.f.refresh();
    for (let i = 0; i < 500; i++) e.f.shouldHideAIChannel(video('v' + String(i).padStart(10, '0')));
    assert.equal(e.f.status().pendingLookups, 64);
    e.mode('off'); await e.advance(2000);
    assert.equal(e.calls.length, 1);
    assert.equal(e.f.status().pendingLookups, 0);
});

test('metadata request timeout fails open, frees its queue slot and suppresses immediate retry', async () => {
    const e = env('block', {}, async url => url === AI_LIST_URLS.block ? reply('@blocked') : new Promise(() => {}));
    await e.f.refresh(); const item = video(); e.f.shouldHideAIChannel(item);
    await e.advance(16000);
    assert.equal(e.f.status().pendingLookups, 0);
    assert.equal(e.f.shouldHideAIChannel(item), false);
    await e.advance(1000); assert.equal(e.calls.length, 2);
});

test('metadata lookup starts are throttled and at most two requests may remain in flight', async () => {
    const waiting = [];
    const e = env('block', {}, async url => url === AI_LIST_URLS.block ? reply('@blocked') : new Promise(resolve => waiting.push(resolve)));
    await e.f.refresh();
    for (let i = 0; i < 5; i++) e.f.shouldHideAIChannel(video('v' + String(i).padStart(10, '0')));
    await e.advance(0); assert.equal(waiting.length, 1);
    await e.advance(499); assert.equal(waiting.length, 1);
    await e.advance(1); assert.equal(waiting.length, 2);
    await e.advance(1000); assert.equal(waiting.length, 2);
    waiting.shift()(reply(JSON.stringify({type: 'video', author_url: 'https://www.youtube.com/@jawed'})));
    await turn(); await e.advance(0);
    assert.equal(e.calls.filter(call => call.url.includes('/oembed?')).length, 3);
    e.mode('off');
    for (const finish of waiting) finish(reply('{}'));
    await turn(); await e.advance(20000);
});

test('metadata cache is bounded on load and lookup requests honor the per-hour budget', async () => {
    const rows = Array.from({length: 500}, (_, i) => ['v' + String(i).padStart(10, '0'), '@jawed', 1000000000]);
    const e = env('block', {'mutube.aiFilter.metadata.v1': JSON.stringify({schema: 1, entries: rows})});
    await e.f.refresh();
    assert.equal(e.f.status().metadataEntries, 400);
    for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 64; i++) e.f.shouldHideAIChannel(video('u' + String(round * 64 + i).padStart(10, '0')));
        await e.advance(35000);
    }
    assert.equal(e.calls.filter(call => call.url.includes('/oembed?')).length, 120);
    assert.ok(e.f.status().metadataEntries <= 400);
    e.mode('off'); await e.advance(60 * 60 * 1000);
    assert.equal(e.calls.filter(call => call.url.includes('/oembed?')).length, 120);
});
