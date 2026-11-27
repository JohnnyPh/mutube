const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, 'vendor/mods', name), 'utf8');
const strip = text => text.replace(/^import .*;\r?\n/gm, '').replace(/export \{[\s\S]*$/, '');
const panel = {panelId: 'PAcontext_menu', params: 'native-opaque-params'};
const nativePanel = {showEngagementPanelEndpoint: {
    identifier: {tag: panel.panelId}, globalConfiguration: {params: panel.params}
}};
const tile = command => ({tileRenderer: {
    style: 'TILE_STYLE_YTLR_DEFAULT', contentId: 'abcdefghijk',
    metadata: {tileMetadataRenderer: {title: {simpleText: 'Video'}, lines: [
        {lineRenderer: {items: [{lineItemRenderer: {text: {simpleText: 'Channel'}}}]}}
    ]}},
    header: {tileHeaderRenderer: {thumbnail: {thumbnails: [{url: 'https://i.ytimg.com/vi/abcdefghijk/default.jpg'}]}}},
    onSelectCommand: {watchEndpoint: {videoId: 'abcdefghijk'}},
    ...(command ? {onLongPressCommand: command} : {})
}});

function menuEnvironment() {
    const context = {JSON: {parse: JSON.parse, stringify: JSON.stringify},
        configRead: key => key === 'enableLongPress', t: key => key,
        findFeedbackToken: value => {
            if (!value || typeof value !== 'object') return null;
            return value.feedbackToken || Object.values(value).map(context.findFeedbackToken).find(Boolean);
        }};
    vm.createContext(context);
    vm.runInContext(strip(source('ui/ytUI.js')), context);
    const code = source('features/adblock.js');
    vm.runInContext(code.slice(code.indexOf('function addLongPress(')), context);
    return context;
}

test('engagement-panel feedback retains the original native command and tile context on reprocessing', () => {
    const env = menuEnvironment();
    const command = {clickTrackingParams: 'native-click-context', showEngagementPanelEndpoint: {
        ...nativePanel.showEngagementPanelEndpoint,
        engagementPanelExtras: {tvEngagementPanelExtras: {native: 'keep'}},
        panelLoadingStrategy: {engagementType: 'native-strategy'}
    }};
    const item = tile(command);
    env.addLongPress([item]);
    env.addLongPress([item]);
    assert.strictEqual(item.tileRenderer.onLongPressCommand, command);
    assert.equal(item.tileRenderer.onLongPressCommand.showMenuCommand, undefined);
});

test('legacy native menus keep feedback endpoints and add queue only once', () => {
    const env = menuEnvironment();
    const feedback = {menuServiceItemRenderer: {serviceEndpoint: {
        clickTrackingParams: 'native-feedback-context', feedbackEndpoint: {feedbackToken: 'native-token'}
    }}};
    const menu = [feedback];
    const command = {showMenuCommand: {contentId: 'abcdefghijk', menu: {menuRenderer: {items: menu}}}};
    const item = tile(command);
    env.addLongPress([item]);
    env.addLongPress([item]);
    assert.strictEqual(item.tileRenderer.onLongPressCommand, command);
    assert.strictEqual(menu[0], feedback);
    const custom = menu.map(row => row.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.customAction).filter(Boolean);
    assert.equal(custom.filter(action => action.action === 'ADD_TO_QUEUE').length, 1);
    assert.equal(custom.some(action => ['NOT_INTERESTED', 'DONT_RECOMMEND_CHANNEL'].includes(action.action)), false);
    assert.equal(menu.some(row => row.menuServiceItemRenderer?.serviceEndpoint?.customAction), false);
});

test('native engagement-panel and feedback commands pass through with original execution context', () => {
    const calls = [];
    const instance = {resolveCommand(command, context) { calls.push({command, context, receiver: this}); return 'native-result'; }};
    const env = {window: {_yttv: {native: {instance}}}};
    vm.createContext(env);
    const code = source('resolveCommand.js').replace(/^import .*;\r?\n/gm, '')
        .replace(/^export default /gm, '').replace(/^export /gm, '');
    vm.runInContext(code, env);
    env.patchResolveCommand();
    const context = {form: {containerTrackingParams: 'originating-tile-tracking', nativeFormData: 'keep'}};
    const feedback = {feedbackEndpoint: {feedbackToken: 'native-feedback-token'}, clickTrackingParams: 'native-click'};
    for (const command of [nativePanel, feedback]) {
        assert.equal(instance.resolveCommand(command, context), 'native-result');
        assert.strictEqual(calls.at(-1).command, command);
        assert.strictEqual(calls.at(-1).context, context);
        assert.strictEqual(calls.at(-1).receiver, instance);
    }
});

test('lockup panel wrappers and command-executor references retain their opaque params', () => {
    const env = menuEnvironment();
    const item = {lockupViewModel: {rendererContext: {commandContext: {onLongPress: {innertubeCommand: nativePanel}}}}};
    assert.equal(JSON.stringify(env.getFeedbackPanel(item)), JSON.stringify(panel));
    const executor = {commandExecutorCommand: {commands: [{signalAction: {signal: 'NATIVE_CONTEXT'}}, nativePanel]}};
    assert.equal(JSON.stringify(env.getFeedbackPanel(tile(executor))), JSON.stringify(panel));
    const wrapped = {innertubeCommand: executor, nativeWrapperContext: 'keep'};
    for (const onLongPress of [wrapped, nativePanel]) {
        const lockup = {lockupViewModel: {contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
            rendererContext: {commandContext: {onLongPress}}}};
        env.addLongPress([lockup]);
        assert.strictEqual(lockup.lockupViewModel.rendererContext.commandContext.onLongPress, onLongPress);
    }
    const executedTile = tile(executor);
    env.addLongPress([executedTile]);
    assert.strictEqual(executedTile.tileRenderer.onLongPressCommand, executor);
});

test('unfamiliar server menus and native feedback are not replaced or invented', () => {
    const env = menuEnvironment();
    const original = {someNewServerEndpoint: {opaque: 'keep'}};
    const unknown = tile(original);
    env.addLongPress([unknown]);
    assert.strictEqual(unknown.tileRenderer.onLongPressCommand, original);
    const menu = [{menuServiceItemRenderer: {serviceEndpoint: {feedbackEndpoint: {feedbackToken: 'native-token'}}}}];
    env.restoreFeedbackMenuItems(tile(nativePanel), menu);
    assert.equal(menu.length, 1);
    const noPanel = tile();
    env.addLongPress([noPanel]);
    assert.equal(noPanel.tileRenderer.onLongPressCommand.showMenuCommand.menu.menuRenderer.items.some(row =>
        ['NOT_INTERESTED', 'DONT_RECOMMEND_CHANNEL'].includes(row.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.customAction?.action)), false);
});

test('tokens embedded in custom queue parameters do not masquerade as native menu feedback', () => {
    const env = menuEnvironment();
    const menu = [{menuServiceItemRenderer: {serviceEndpoint: {playlistEditEndpoint: {customAction: {
        action: 'ADD_TO_QUEUE', parameters: {trackingData: {feedbackEndpoint: {feedbackToken: 'copied-token'}}}
    }}}}}];
    env.restoreFeedbackMenuItems(tile(nativePanel), menu);
    assert.equal(menu.length, 3);
    const native = [{menuNavigationItemRenderer: {navigationEndpoint: {commandExecutorCommand: {commands: [
        {openPopupAction: {popup: {feedbackEndpoint: {feedbackToken: 'native-token'}}}}
    ]}}}}];
    env.restoreFeedbackMenuItems(tile(nativePanel), native);
    assert.equal(native.length, 1);
});

test('feedback reasons use the current native text/token schema; unavailable tokens never send feedback', async () => {
    const requests = [], popups = [], toasts = [];
    const context = {
        console: {error() {}}, t: key => key,
        getFeedbackPanelTokens: async () => ['not-interested-token', 'channel-token'],
        sendFeedbackToken: async token => {requests.push(token); return {feedbackResponses: [{followUpDialog: {dismissalFollowUpRenderer: {
            dismissalReasonsPrompt: {simpleText: 'Why?'}, reasons: [{dismissalReasonTextRenderer: {
                text: {runs: [{text: 'Already watched'}]}, feedback: {feedbackEndpoint: {feedbackToken: 'reason-token'}}
            }}]
        }}}]};},
        showToast: (...args) => toasts.push(args),
        buttonItem: (text, icon, commands) => ({text, commands}),
        overlayPanelItemListRenderer: buttons => buttons,
        showModal: (...args) => popups.push(args)
    };
    vm.createContext(context);
    const code = source('resolveCommand.js');
    vm.runInContext(code.slice(code.indexOf('async function markFeedback(')), context);
    await context.markFeedback(panel, 0, true);
    assert.deepEqual(requests, ['not-interested-token']);
    assert.equal(toasts.length, 0);
    assert.equal(popups[0][1][0].text.title, 'Already watched');
    assert.equal(popups[0][1][0].commands[1].customAction.parameters.token, 'reason-token');
    await context.markFeedback(panel, 1, false);
    assert.deepEqual(requests, ['not-interested-token', 'channel-token']);
    assert.equal(toasts.length, 0);
    context.getFeedbackPanelTokens = async () => [];
    await context.markFeedback(panel, 1, false);
    assert.equal(requests.length, 2);
    assert.equal(toasts.at(-1)[1], 'toasts.feedbackUnavailable');
});

test('legacy follow-up feedback closes its popup without a success toast', async () => {
    const requests = [], commands = [], toasts = [];
    const context = {
        sendFeedbackToken: async token => { requests.push(token); return {}; },
        resolveCommand: command => commands.push(command),
        showToast: (...args) => toasts.push(args),
        t: key => key, console: {error() {}}
    };
    vm.createContext(context);
    const code = source('resolveCommand.js');
    vm.runInContext(code.slice(code.indexOf('function customAction('), code.indexOf('// YouTube moved the "Not interested"')), context);
    context.customAction('FEEDBACK_REASON', {token: 'reason-token'});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, ['reason-token']);
    assert.equal(commands[0].signalAction.signal, 'POPUP_BACK');
    assert.equal(toasts.length, 0);
});
