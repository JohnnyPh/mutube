const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const code = fs.readFileSync(path.join(root, 'vendor/mods/features/aiBrowse.js'), 'utf8');

test('async AI results coalesce a native browse refresh and never reload playback or an open modal', () => {
    let now = 0, allowed = false, reloads = 0, next = 0;
    const timers = new Map();
    const context = {setTimeout, clearTimeout, Date};
    vm.createContext(context);
    vm.runInContext(code.slice(code.indexOf('export function'), code.indexOf('\nconst refresh =')).replace('export ', ''), context);
    const queue = context.createAIBrowseRefresh({canRefresh: () => allowed, reload: () => reloads++, now: () => now,
        schedule: (callback, delay) => {timers.set(++next, {callback, at: now + delay}); return next;}, cancel: id => timers.delete(id)});
    const advance = delta => {
        now += delta;
        for (const [id, timer] of Array.from(timers)) if (timer.at <= now) {timers.delete(id); timer.callback();}
    };
    queue.request(); queue.request(); queue.request();
    assert.equal(timers.size, 1);
    advance(800);
    assert.equal(reloads, 0, 'playback/modal state must retain the pending update');
    allowed = true; queue.resume(); advance(800);
    assert.equal(reloads, 1);
    queue.request(); advance(800);
    assert.equal(reloads, 1, 'metadata hits cannot refresh faster than once per ten seconds');
    advance(9200);
    assert.equal(reloads, 2);
    queue.resume(); advance(10000);
    assert.equal(reloads, 2, 'no periodic refresh after pending work was consumed');
});

test('native settings expose exactly one AI row with three explicit modes', () => {
    const source = fs.readFileSync(path.join(root, 'vendor/mods/ui/settings.js'), 'utf8');
    assert.equal((source.match(/menuId: 'tt-ai-filter'/g) || []).length, 1);
    assert.match(source, /options: \['off', 'block', 'block\+warn'\]\.map/);
    for (const language of ['en', 'vi']) {
        const json = JSON.parse(fs.readFileSync(path.join(root, 'vendor/mods/translations/resources', language + '.json')));
        const text = json.settings.options.misc.options.aiFilter;
        assert.ok(text.title && text.subtitle);
        assert.deepEqual(Object.keys(text.modes), ['off', 'block', 'block+warn']);
    }
});

test('production refresh wiring defers watch routes, PiP and open native menus', () => {
    for (const blocked of ['watch', 'pip', 'menu', null]) {
        const timers = [], signals = [];
        let notify;
        const context = {Date, setTimeout: callback => {timers.push(callback); return timers.length;}, clearTimeout() {},
            window: {location: {hash: blocked === 'watch' ? '#/watch?v=abcdefghijk' : '#/'},
                isPipPlaying: blocked === 'pip',
                addEventListener() {}, getComputedStyle: () => ({display: 'block', visibility: 'visible'})},
            document: {querySelectorAll: () => blocked === 'menu' ? [{getClientRects: () => [{}]}] : [], addEventListener() {}},
            subscribeAIChanges: callback => {notify = callback;},
            configChangeEmitter: {addEventListener() {}}, refreshAILists() {},
            resolveCommand: command => signals.push(command.signalAction.signal)
        };
        vm.createContext(context);
        vm.runInContext(code.replace(/^import .*;\n/gm, '').replace(/^export /gm, ''), context);
        notify(); timers.shift()();
        assert.deepEqual(signals, blocked ? [] : ['SOFT_RELOAD_PAGE'], blocked);
    }
});
