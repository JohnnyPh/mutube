const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, 'vendor/mods', name), 'utf8');
const script = name => source(name)
    .replace(/^import\s[\s\S]*?;\r?\n/gm, '')
    .replace(/^export default (?=function\b)/gm, '')
    .replace(/^export default .*;\r?$/gm, '')
    .replace(/^export\s+(?=(?:function|const|let|class)\b)/gm, '');
const copy = value => JSON.parse(JSON.stringify(value));
const entry = (id, title = id, extra = {}) => ({guideEntryRenderer: {
    formattedTitle: {simpleText: title},
    navigationEndpoint: {browseEndpoint: {browseId: id, params: 'native-params-' + id}, clickTrackingParams: 'native-tracking'},
    ...extra
}});
const search = () => ({guideEntryRenderer: {formattedTitle: {simpleText: 'Search'}, navigationEndpoint: {searchEndpoint: {params: 'native-search'}}}});
const shorts = () => ({guideEntryRenderer: {formattedTitle: {simpleText: 'Shorts'}, navigationEndpoint: {reelWatchEndpoint: {
    watchEndpointSource: 'REEL_WATCH_ENDPOINT_SOURCE_SHORTS_PIVOT_BAR', videoId: 'native-shorts-video'
}}}});
const unknown = () => ({guideEntryRenderer: {formattedTitle: {simpleText: 'Future native item'}, navigationEndpoint: {futureEndpoint: {token: 'keep-me'}}}});
const guide = (...sections) => ({responseContext: {untouched: true}, items: sections.map(items => ({guideSectionRenderer: {items}}))});

function harness(saved = {}, protectedProfile = false, realConfig = false) {
    const config = {sidebarContentsOrder: [], disabledSidebarContents: [], disableChannelsOnSidebar: false, enableShorts: true, ...copy(saved)};
    const callbacks = [];
    const writes = [];
    const reloads = [];
    const popups = [];
    let isProtected = protectedProfile;
    let stored = JSON.stringify(config);
    let executor = {executeFunction: command => reloads.push(command.actionName), commandFunction: function (actionName) {this.actionName = actionName;}};
    const context = {
        JSON: {parse: JSON.parse, stringify: JSON.stringify},
        console: {warn() {}, info() {}},
        configRead: key => config[key],
        configWrite: (key, value) => {
            config[key] = value;
            stored = JSON.stringify(config);
            writes.push(key);
            for (const callback of callbacks) callback({detail: {key, value}});
        },
        configChangeEmitter: {addEventListener: (type, callback) => {assert.equal(type, 'configChange'); callbacks.push(callback);}},
        isKids: () => isProtected,
        getCommandExecutor: () => {if (executor instanceof Error) throw executor; return executor;},
        GuideEntryRenderer: (title, endpoint, icon) => ({guideEntryRenderer: {formattedTitle: {simpleText: title}, navigationEndpoint: endpoint, icon: {iconType: icon}}}),
        t: key => key,
        getGuide: async () => {throw Error('Test must supply a guide response');},
        buttonItem: (title, icons, commands) => ({...title, ...icons, commands}),
        overlayPanelItemListRenderer: buttons => buttons,
        showModal: (header, buttons, id, update) => {popups.push({header, buttons, id, update});}
    };
    vm.createContext(context);
    if (realConfig) {
        context.window = {localStorage: {'ytaf-configuration': JSON.stringify(config)}};
        context.CustomEvent = function (type, options) {this.type = type; this.detail = options.detail;};
        vm.runInContext(script('config.js'), context);
    }
    vm.runInContext(script('ui/guideEntries.js'), context);
    vm.runInContext(script('ui/customGuideAction.js'), context);
    const helpers = vm.runInContext('({guideEntryId, guideSections})', context);
    return {
        context, config, writes, reloads, popups, ...helpers,
        apply: value => context.applyGuideSettings(value),
        parse: value => context.JSON.parse(JSON.stringify(value)),
        set: context.configWrite,
        stored: () => JSON.parse(realConfig ? context.window.localStorage['ytaf-configuration'] : stored),
        protect: value => {isProtected = value;},
        executor: value => {executor = value;},
        sidebar: response => {
            context.getGuide = async () => response;
            vm.runInContext(script('ui/sidebarModification.js'), context);
            return (...args) => context.showSetting(...args);
        },
        commands: () => {
            context.window = {...context.window, _yttv: {client: {instance: {resolveCommand: () => true}}}};
            context.showGuideSettings = (...args) => context.showSetting(...args);
            vm.runInContext(script('resolveCommand.js'), context);
            context.patchResolveCommand();
            return commands => context.window._yttv.client.instance.resolveCommand({commandExecutorCommand: {commands}});
        }
    };
}

const ids = (env, section) => Array.from(section.items, item => env.guideEntryId(item));

test('guide IDs distinguish Search, Shorts and unknown endpoints without changing native data', () => {
    const env = harness();
    const fixtures = [entry('FEhome'), search(), shorts(), unknown(), {guideEntryRenderer: {navigationEndpoint: {kidsHomeEndpoint: {}}}}, null, {}];
    const before = JSON.stringify(fixtures);
    assert.deepEqual(fixtures.map(env.guideEntryId), ['FEhome', 'search', 'FEshorts', null, null, null, null]);
    assert.equal(JSON.stringify(fixtures), before);
    const response = {items: [null, {guideSectionRenderer: {items: []}}, {otherRenderer: {}}, {guideSectionRenderer: {items: 'bad'}}, {guideSectionRenderer: {items: [search()]}}]};
    const sections = env.guideSections(response);
    assert.equal(sections.length, 2);
    assert.strictEqual(sections[0], response.items[1].guideSectionRenderer);
    for (const value of [null, 1, 'text', {}, {items: null}]) assert.equal(env.guideSections(value).length, 0);
});

test('saved hidden categories apply on startup while Search does not hide Shorts or future native entries', () => {
    const env = harness({disabledSidebarContents: ['FEhome', 'search']});
    const future = unknown();
    const reel = shorts();
    const response = env.parse(guide([entry('FEhome'), future, search(), reel, entry('FEsubscriptions')]));
    assert.deepEqual(ids(env, response.items[0].guideSectionRenderer), [null, 'FEshorts', 'FEsubscriptions']);
    assert.deepEqual(response.items[0].guideSectionRenderer.items[0], future);
    assert.deepEqual(response.items[0].guideSectionRenderer.items[1], reel);
    assert.deepEqual(env.stored().disabledSidebarContents, ['FEhome', 'search']);
    assert.deepEqual(env.reloads, [], 'learning native IDs while parsing must not reload recursively');
});

test('hidden entries remain selectable and can be restored from the original-items snapshot', () => {
    const env = harness({disabledSidebarContents: ['search']});
    const response = guide([entry('FEhome'), search(), entry('FEsubscriptions')]);
    env.apply(response);
    const section = response.items[0].guideSectionRenderer;
    assert.deepEqual(ids(env, section), ['FEhome', 'FEsubscriptions']);
    assert.ok(section.originalItems.some(item => env.guideEntryId(item) === 'search'));
    env.set('disabledSidebarContents', []);
    env.apply(response);
    assert.deepEqual(ids(env, section), ['FEhome', 'search', 'FEsubscriptions']);
    assert.deepEqual(env.reloads, ['reloadGuideAction']);
    const restarted = harness(env.stored());
    assert.deepEqual(ids(restarted, restarted.parse(guide([search(), entry('FEhome')])).items[0].guideSectionRenderer), ['FEhome', 'search']);
});

test('sorting moves only recognized main-section slots and keeps endpoint params, unknown anchors and other groups', () => {
    const env = harness({sidebarContentsOrder: ['FEsubscriptions', 'FEhome', 'search']});
    const home = entry('FEhome');
    const future = unknown();
    const subscription = entry('FEsubscriptions');
    const secondary = [entry('UCnative', 'Native channel'), {guideDividerRenderer: {native: true}}];
    const response = guide([home, future, search(), subscription], secondary);
    env.apply(response);
    const section = response.items[0].guideSectionRenderer;
    assert.deepEqual(ids(env, section), ['FEsubscriptions', null, 'FEhome', 'search']);
    assert.strictEqual(section.items[0], subscription);
    assert.strictEqual(section.items[1], future);
    assert.strictEqual(section.items[2], home);
    assert.equal(section.items[0].guideEntryRenderer.navigationEndpoint.browseEndpoint.params, 'native-params-FEsubscriptions');
    assert.deepEqual(response.items[1].guideSectionRenderer.items, secondary);
});

test('an unconfigured adult guide keeps its complete native response and learns IDs without a reload loop', () => {
    const env = harness();
    const response = guide([entry('FEhome'), unknown(), search()], [entry('UCnative', 'Native channel')]);
    const before = JSON.stringify(response);
    env.apply(response);
    assert.equal(JSON.stringify(response), before);
    assert.deepEqual(Array.from(env.config.sidebarContentsOrder), ['FEhome', 'search']);
    assert.deepEqual(env.reloads, []);
    env.apply(response);
    assert.equal(env.writes.filter(key => key === 'sidebarContentsOrder').length, 1);
});

test('Kids and unknown profiles keep the native guide despite adult hide, order and channel preferences', () => {
    const env = harness({disabledSidebarContents: ['search', 'FEhome'], disableChannelsOnSidebar: true,
        sidebarContentsOrder: [{browseId: 'UCadultpin', title: 'Adult pin'}, 'search', 'FEhome']}, true);
    const response = guide([entry('FEhome'), search(), {guideEntryRenderer: {navigationEndpoint: {kidsHomeEndpoint: {}}}}], [entry('UCnative')]);
    const before = JSON.stringify(response);
    assert.strictEqual(env.apply(response), response);
    assert.equal(JSON.stringify(response), before);
    assert.deepEqual(env.writes, []);
    env.protect(false);
    assert.notEqual(JSON.stringify(env.apply(copy(response))), before, 'adult preferences resume only after an adult identity is known');
    env.protect(true);
    assert.equal(JSON.stringify(env.apply(copy(response))), before);
});

test('channel pins are added once, preserve matching native endpoints and obey the channel visibility setting', () => {
    const env = harness({sidebarContentsOrder: ['search', {browseId: 'UCsaved', title: 'Saved channel'}, {browseId: 'UCnative', title: 'Saved duplicate title'}]});
    const native = entry('UCnative', 'Native channel');
    const original = guide([search(), native], [entry('UCsecondary', 'Secondary channel'), unknown()]);
    const response = env.apply(copy(original));
    env.apply(response);
    const main = response.items[0].guideSectionRenderer;
    assert.equal(main.items.filter(item => env.guideEntryId(item) === 'UCsaved').length, 1);
    assert.equal(main.items.filter(item => env.guideEntryId(item) === 'UCnative').length, 1);
    assert.deepEqual(main.items.find(item => env.guideEntryId(item) === 'UCnative'), native);
    env.set('disableChannelsOnSidebar', true);
    env.apply(response);
    for (const section of env.guideSections(response)) assert.ok(ids(env, section).every(id => !id || !id.startsWith('UC')));
    env.set('disableChannelsOnSidebar', false);
    env.apply(response);
    assert.ok(ids(env, main).includes('UCsaved'));
    env.set('sidebarContentsOrder', ['search', 'UCnative']);
    env.apply(response);
    assert.equal(main.items.some(item => env.guideEntryId(item) === 'UCsaved'), false, 'unpin must also work on the cached response');
    const unpinned = env.apply(copy(original));
    assert.equal(unpinned.items[0].guideSectionRenderer.items.some(item => env.guideEntryId(item) === 'UCsaved'), false);
});

test('filtering covers multiple native groups without deleting unknown renderers or treating thumbnails as channels', () => {
    const env = harness({disabledSidebarContents: ['FEhome'], disableChannelsOnSidebar: true});
    const future = unknown();
    future.guideEntryRenderer.thumbnail = {thumbnails: [{url: 'native-art'}]};
    const divider = {guideDividerRenderer: {native: true}};
    const response = env.apply(guide([entry('FEhome'), divider], [entry('UCnative'), future, entry('FElibrary')]));
    assert.deepEqual(ids(env, response.items[0].guideSectionRenderer), [null]);
    assert.deepEqual(ids(env, response.items[1].guideSectionRenderer), [null, 'FElibrary']);
    assert.strictEqual(response.items[1].guideSectionRenderer.items[0], future);
});

test('footer entries are filtered without sorting native groups or inserting channel pins into the footer', () => {
    const env = harness({disabledSidebarContents: ['FEsettings'],
        sidebarContentsOrder: ['FEsettings', 'search', {browseId: 'UCsaved', title: 'Saved channel'}]});
    const account = {guideAccountEntryRenderer: {native: true, endpoint: {accountAction: 'keep'}}};
    const response = guide([search(), entry('FEhome')]);
    response.footer = {guideSectionRenderer: {items: [entry('FEsettings', 'Settings'), account]}};
    env.apply(response);
    assert.deepEqual(ids(env, response.footer.guideSectionRenderer), [null]);
    assert.strictEqual(response.footer.guideSectionRenderer.items[0], account);
    assert.ok(ids(env, response.items[0].guideSectionRenderer).includes('UCsaved'));
    assert.equal(response.footer.guideSectionRenderer.originalItems.some(item => env.guideEntryId(item) === 'UCsaved'), false);
    env.set('disabledSidebarContents', []);
    env.apply(response);
    assert.deepEqual(ids(env, response.footer.guideSectionRenderer), ['FEsettings', null]);
});

test('an account section before navigation cannot receive channel pins or steal the sorting popup', async () => {
    for (const hasSearch of [true, false]) {
        const env = harness({sidebarContentsOrder: ['search', 'FEsubscriptions', {browseId: 'UCsaved', title: 'Saved channel'}, 'FEhome']});
        const account = {guideSigninEntryRenderer: {native: true, signInEndpoint: {token: 'native-sign-in'}}};
        const nav = [entry('FEhome', 'Home'), hasSearch ? search() : entry('FEsubscriptions', 'Subscriptions')];
        const response = guide([account], nav, [entry('UCsecondary', 'Secondary channel')]);
        response.footer = {guideSectionRenderer: {items: [entry('FEsettings', 'Settings')]}};
        const originalAccount = JSON.stringify(response.items[0]);
        const originalFooter = JSON.stringify(response.footer);
        env.apply(response);
        assert.equal(JSON.stringify(response.items[0]), originalAccount);
        assert.equal(JSON.stringify(response.footer), originalFooter);
        assert.deepEqual(ids(env, response.items[1].guideSectionRenderer), [hasSearch ? 'search' : 'FEsubscriptions', 'UCsaved', 'FEhome']);
        const pins = env.guideSections(response).flatMap(section => section.items).filter(item => env.guideEntryId(item) === 'UCsaved');
        assert.equal(pins.length, 1);
        const show = env.sidebar(response);
        show('sortSidebarContents');
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(Array.from(env.popups.at(-1).buttons, button => button.title), [hasSearch ? 'Search' : 'Subscriptions', 'Saved channel', 'Home']);
    }
});

test('native refresh is requested for sidebar settings only and tolerates missing or throwing services', () => {
    const env = harness();
    env.set('disabledSidebarContents', ['search']);
    env.set('disableChannelsOnSidebar', true);
    env.set('sidebarContentsOrder', ['search']);
    env.set('enableHdr', false);
    assert.deepEqual(env.reloads, ['reloadGuideAction', 'reloadGuideAction', 'reloadGuideAction']);
    for (const executor of [undefined, {}, {executeFunction() {}}, {commandFunction: function () {}}, Error('not ready')]) {
        env.executor(executor);
        assert.doesNotThrow(() => env.set('disabledSidebarContents', []));
    }
});

test('JSON interception preserves non-guide data and original parse errors, including malformed sidebar preferences', () => {
    const env = harness({disabledSidebarContents: null, sidebarContentsOrder: [null, {}, 42], disableChannelsOnSidebar: 'true'});
    for (const value of [null, 3, 'text', [], {}, {items: [null, {}, {guideSectionRenderer: {items: null}}]}]) {
        assert.deepEqual(env.parse(value), value);
    }
    assert.doesNotThrow(() => env.parse(guide([null, {}, unknown(), entry('FEhome')])));
    assert.throws(() => env.context.JSON.parse('{invalid'), {name: 'SyntaxError'});
});

test('sidebar hide options use canonical IDs across groups and retain hidden entries without listing unknown rows as Search', async () => {
    const env = harness({disabledSidebarContents: ['search']});
    const missingTitle = {guideEntryRenderer: {navigationEndpoint: {browseEndpoint: {browseId: 'FEnotitle'}}}};
    const response = env.apply(guide([search(), shorts(), unknown(), missingTitle], [entry('UCnative', 'Native channel'), search(), {otherRenderer: {}}]));
    response.footer = {guideSectionRenderer: {items: [entry('FEsettings', 'Settings')]}};
    const show = env.sidebar(response);
    show('disabledSidebarContents');
    await new Promise(resolve => setImmediate(resolve));
    const popup = env.popups.at(-1);
    assert.equal(popup.id, 'tt-sidebar-settings');
    assert.deepEqual(Array.from(popup.buttons, button => button.title), ['Search', 'Shorts', 'Native channel', 'Settings']);
    const settings = Array.from(popup.buttons, button => button.commands[0].setClientSettingEndpoint.settingDatas[0]);
    assert.deepEqual(settings.map(setting => setting.clientSettingEnum.item), ['disabledSidebarContents', 'enableShorts', 'disabledSidebarContents', 'disabledSidebarContents']);
    assert.deepEqual(settings.map(setting => setting.arrayValue ?? setting.boolValue), ['search', false, 'UCnative', 'FEsettings']);
    assert.equal(popup.buttons[0].secondaryIcon, 'CHECK_BOX');
    assert.equal(popup.buttons[1].secondaryIcon, 'CHECK_BOX_OUTLINE_BLANK');
});

test('sort options stay in the main group, accept native title runs and move Shorts using its real ID', async () => {
    const env = harness({sidebarContentsOrder: ['search', 'FEshorts', 'FEhome']});
    const home = entry('FEhome');
    home.guideEntryRenderer.formattedTitle = {runs: [{text: 'Native '}, {text: 'Home'}]};
    const response = env.apply(guide([search(), shorts(), home], [entry('UCsecondary', 'Secondary channel')]));
    const show = env.sidebar(response);
    show('sortSidebarContents');
    await new Promise(resolve => setImmediate(resolve));
    const popup = env.popups.at(-1);
    assert.deepEqual(Array.from(popup.buttons, button => button.title), ['Search', 'Shorts', 'Native Home']);
    show('MOVE_GUIDE_BUTTON', {item: shorts(), direction: 'up'});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(Array.from(env.config.sidebarContentsOrder), ['FEshorts', 'search', 'FEhome']);
    assert.ok(env.reloads.includes('reloadGuideAction'));
});

test('sidebar checkbox commands persist hide/unhide through the real command handler and refresh both views', async () => {
    const env = harness();
    const response = env.apply(guide([search(), entry('FEhome')]));
    const show = env.sidebar(response);
    const execute = env.commands();
    show('disabledSidebarContents');
    await new Promise(resolve => setImmediate(resolve));
    execute(env.popups.at(-1).buttons[0].commands);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(Array.from(env.config.disabledSidebarContents), ['search']);
    assert.deepEqual(env.stored().disabledSidebarContents, ['search']);
    assert.equal(env.popups.at(-1).buttons[0].secondaryIcon, 'CHECK_BOX');
    env.apply(response);
    assert.deepEqual(ids(env, response.items[0].guideSectionRenderer), ['FEhome']);
    execute(env.popups.at(-1).buttons[0].commands);
    await new Promise(resolve => setImmediate(resolve));
    env.apply(response);
    assert.deepEqual(ids(env, response.items[0].guideSectionRenderer), ['search', 'FEhome']);
    assert.equal(env.popups.at(-1).buttons[0].secondaryIcon, 'CHECK_BOX_OUTLINE_BLANK');
    assert.deepEqual(env.reloads, ['reloadGuideAction', 'reloadGuideAction']);
});

test('Move Up and Down follow visible neighbors instead of obsolete IDs in the saved order', async () => {
    const env = harness({sidebarContentsOrder: ['search', 'FEobsolete', 'FEhome', 'FEsubscriptions']});
    const response = env.apply(guide([search(), entry('FEhome', 'Home'), entry('FEsubscriptions', 'Subscriptions')]));
    const show = env.sidebar(response);
    const execute = env.commands();
    show('sortSidebarContents');
    await new Promise(resolve => setImmediate(resolve));
    const move = async icon => {
        const home = env.popups.at(-1).buttons.find(button => button.title === 'Home');
        assert.ok(home);
        execute(home.commands);
        const action = env.popups.at(-1).buttons.find(button => button.icon === icon);
        assert.ok(action);
        execute(action.commands);
        await new Promise(resolve => setImmediate(resolve));
        env.apply(response);
    };
    await move('UP_ARROW');
    assert.deepEqual(ids(env, response.items[0].guideSectionRenderer), ['FEhome', 'search', 'FEsubscriptions']);
    assert.deepEqual(Array.from(env.popups.at(-1).buttons, button => button.title), ['Home', 'Search', 'Subscriptions']);
    assert.ok(env.config.sidebarContentsOrder.includes('FEobsolete'), 'a stale ID must not block moving or be silently discarded');
    await move('DOWN_ARROW');
    assert.deepEqual(ids(env, response.items[0].guideSectionRenderer), ['search', 'FEhome', 'FEsubscriptions']);
    assert.deepEqual(env.reloads, ['reloadGuideAction', 'reloadGuideAction']);
});

test('both Shorts menus use one effective preference and preserve saved hide intent until an explicit change', async () => {
    for (const saved of [
        {enableShorts: false},
        {enableShorts: true, disabledSidebarContents: ['FEshorts', 'FEhome']}
    ]) {
        const env = harness(saved, false, true);
        assert.equal(env.context.configRead('enableShorts'), false);
        assert.deepEqual(env.stored().disabledSidebarContents, saved.disabledSidebarContents || [], 'reading must not migrate saved choices');
        const response = env.apply(guide([search(), shorts(), entry('FEhome')]));
        assert.equal(ids(env, response.items[0].guideSectionRenderer).includes('FEshorts'), false);
        const show = env.sidebar(response);
        const execute = env.commands();
        const shortsRow = () => env.popups.at(-1).buttons.find(button => button.title === 'Shorts');
        show('disabledSidebarContents');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(shortsRow().secondaryIcon, 'CHECK_BOX', 'checked in Hide menu means the feature is hidden');
        execute(shortsRow().commands);
        await new Promise(resolve => setImmediate(resolve));
        env.apply(response);
        assert.equal(env.context.configRead('enableShorts'), true, 'sidebar Show must also enable the feed setting');
        assert.equal(ids(env, response.items[0].guideSectionRenderer).includes('FEshorts'), true);
        assert.equal(shortsRow().secondaryIcon, 'CHECK_BOX_OUTLINE_BLANK');
        assert.equal(env.stored().disabledSidebarContents.includes('FEshorts'), false);
        assert.equal(env.stored().disabledSidebarContents.includes('FEhome'), (saved.disabledSidebarContents || []).includes('FEhome'));
        execute(shortsRow().commands);
        await new Promise(resolve => setImmediate(resolve));
        env.apply(response);
        assert.equal(env.context.configRead('enableShorts'), false, 'sidebar Hide must also disable Shorts feeds');
        assert.equal(ids(env, response.items[0].guideSectionRenderer).includes('FEshorts'), false);
        assert.equal(shortsRow().secondaryIcon, 'CHECK_BOX');
        env.set('enableShorts', true);
        env.apply(response);
        show('disabledSidebarContents');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(ids(env, response.items[0].guideSectionRenderer).includes('FEshorts'), true, 'the Misc switch must restore the sidebar too');
        assert.equal(shortsRow().secondaryIcon, 'CHECK_BOX_OUTLINE_BLANK');
        assert.deepEqual(env.reloads, ['reloadGuideAction', 'reloadGuideAction', 'reloadGuideAction']);
    }
});
