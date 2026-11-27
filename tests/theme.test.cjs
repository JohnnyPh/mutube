const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../vendor/mods/ui/theme.js'), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/export default updateStyle;?/, '');

function environment() {
    // Semantic host and background class verified in public Kabuki guide module
    // OoTvYc (2026-11-23). This is CSS/DOM validation, not Cobalt rendering proof.
    const dom = new JSDOM(`<!doctype html><html><head><style nonce="native-nonce">
        .geClSe {background-color:#0f0f0f; opacity:1; transform:translateX(-16.25rem)}
        .app-quality-root .QyMBZc .geClSe {background-color:transparent}
        .geClSe.native-hidden {opacity:0}
        </style></head><body class="app-quality-root"><div id="container">
        <ytlr-guide-response class="QyMBZc"><div class="geClSe"></div><div class="VkBCN"></div><div class="XnIXw">Modern guide</div></ytlr-guide-response>
        <ytlr-guide-response><yt-focus-container>Legacy guide</yt-focus-container></ytlr-guide-response>
        <div id="content"><div class="geClSe" id="unrelated">Thumbnail</div></div></div></body></html>`, {runScripts: 'outside-only'});
    const colors = {focusContainerColor: '#112233', routeColor: '#223344'};
    dom.window.configRead = key => colors[key];
    dom.window.eval(source);
    return {dom, window: dom.window, colors};
}

test('the native modern guide background and legacy focus surface are opaque without changing guide visibility or content', () => {
    const {dom, window} = environment();
    try {
        const background = window.document.querySelector('ytlr-guide-response > .geClSe');
        assert.equal(window.getComputedStyle(background).backgroundColor, 'rgb(17, 34, 51)');
        assert.equal(window.getComputedStyle(window.document.querySelector('ytlr-guide-response > .VkBCN')).backgroundColor, 'rgb(17, 34, 51)');
        assert.equal(window.getComputedStyle(window.document.querySelector('yt-focus-container')).backgroundColor, 'rgb(17, 34, 51)');
        assert.equal(window.getComputedStyle(window.document.getElementById('unrelated')).backgroundColor, 'rgb(15, 15, 15)', 'do not paint content outside the native guide');
        assert.equal(window.getComputedStyle(background).transform, 'translateX(-16.25rem)');
        background.classList.add('native-hidden');
        assert.equal(window.getComputedStyle(background).opacity, '0', 'native hide animation must retain control');
        const rules = window.document.getElementById('mutube-theme').sheet.cssRules;
        for (const rule of rules) {
            for (const property of ['opacity', 'display', 'overflow', 'position', 'z-index', 'width', 'height', 'transform']) {
                assert.equal(rule.style.getPropertyValue(property), '', 'theme must not override native geometry or compositing');
            }
        }
    } finally {dom.window.close();}
});

test('theme changes replace one nonce-bearing stylesheet and keep native CSS intact', () => {
    const {dom, window, colors} = environment();
    try {
        const native = window.document.querySelector('style[nonce="native-nonce"]');
        const before = native.textContent;
        const theme = window.document.getElementById('mutube-theme');
        assert.equal(theme.nonce, 'native-nonce');
        for (let index = 0; index < 20; index++) {
            colors.focusContainerColor = index % 2 ? '#334455' : '#445566';
            window.updateStyle();
        }
        assert.equal(window.document.querySelectorAll('#mutube-theme').length, 1);
        assert.equal(theme.sheet.cssRules.length, 2);
        assert.equal(native.textContent, before);
        assert.equal(window.getComputedStyle(window.document.querySelector('yt-focus-container')).backgroundColor, 'rgb(51, 68, 85)');
    } finally {dom.window.close();}
});
