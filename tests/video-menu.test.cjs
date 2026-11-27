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

test('engagement-panel feedback uses the native-supported action envelope and survives cached reprocessing', () => {
    const env = menuEnvironment();
    const item = tile(nativePanel);
    env.addLongPress([item]);
    env.addLongPress([item]);
    const menu = item.tileRenderer.onLongPressCommand.showMenuCommand.menu.menuRenderer.items;
    const custom = menu.map(row => row.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.customAction).filter(Boolean);
    assert.equal(custom.filter(action => action.action === 'ADD_TO_QUEUE').length, 1);
    for (const name of ['NOT_INTERESTED', 'DONT_RECOMMEND_CHANNEL']) {
        const actions = custom.filter(action => action.action === name);
        assert.equal(actions.length, 1);
        assert.equal(JSON.stringify(actions[0].parameters), JSON.stringify(panel));
    }
    assert.equal(menu.some(row => row.menuServiceItemRenderer?.serviceEndpoint?.customAction), false);
});

test('lockup panel wrappers and command-executor references retain their opaque params', () => {
    const env = menuEnvironment();
    const item = {lockupViewModel: {rendererContext: {commandContext: {onLongPress: {innertubeCommand: nativePanel}}}}};
    assert.equal(JSON.stringify(env.getFeedbackPanel(item)), JSON.stringify(panel));
    assert.equal(JSON.stringify(env.getFeedbackPanel(tile({commandExecutorCommand: {commands: [{signalAction: {}}, nativePanel]}}))), JSON.stringify(panel));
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
    assert.equal(popups[0][1][0].text.title, 'Already watched');
    assert.equal(popups[0][1][0].commands[1].customAction.parameters.token, 'reason-token');
    context.getFeedbackPanelTokens = async () => [];
    await context.markFeedback(panel, 1, false);
    assert.equal(requests.length, 1);
    assert.equal(toasts.at(-1)[1], 'toasts.feedbackUnavailable');
});
