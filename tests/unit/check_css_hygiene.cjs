'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('U-18 configPage.html removes duplicated inline Customize control CSS while retaining standalone logo and [hidden] rules', () => {
    const html = read('plugin/src/Jellyfin.Plugin.Velvetfin/Configuration/configPage.html');
    const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(html);
    assert(styleMatch, 'expected inline <style> in configPage.html');
    const css = styleMatch[1];

    for (const duplicate of [
        '.mqx-inline .mqx-switch',
        '.mqx-inline .mqx-seg',
        '.mqx-inline .mqx-chip',
        '.mqx-inline .mqx-swatch',
        '.mqx-inline .mqx-service-editor',
        '.mqx-inline .mqx-feeds',
        '.mqx-admin-bar'
    ]) {
        assert.equal(css.includes(duplicate), false, `configPage.html should not duplicate ${duplicate}`);
    }

    assert(css.includes('#velvetfinConfigPage .mqx-inline'), 'keeps inline theme tokens container');
    assert.match(css, /#velvetfinConfigPage \.mqx-inline \[hidden\][^{]*\{[^}]*display:\s*none\s*!important/);
    assert(css.includes('#velvetfinConfigPage .mqx-logo-row'), 'keeps standalone service logo rules');
});

test('U-18 customize.css shares :is(.mqx-panel, .mqx-inline) styles with zero !important and stylesheets drop scratch comments', () => {
    const customizeSrc = read('plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/pages/customize.css');
    const customizeAsset = read('plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css');
    const homeCss = read('plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/home.css');
    const tokensCss = read('plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/tokens.css');

    assert.equal(/!important/.test(customizeSrc), false, 'customize.css must keep zero !important');
    assert(customizeAsset.includes(':is(.mqx-panel,.mqx-inline)') || customizeAsset.includes(':is(.mqx-panel, .mqx-inline)'),
        'customize.css scopes shared rules to :is(.mqx-panel, .mqx-inline)');
    assert(customizeAsset.includes('.mqx-admin-bar'), 'customize.css owns .mqx-admin-bar');
    assert(customizeAsset.includes('.mqx-inline-foot'), 'customize.css owns .mqx-inline-foot');

    assert.equal(homeCss.includes('PROPOSAL ONLY'), false, 'home.css removes stale F07 PROPOSAL ONLY comment');
    assert.equal(homeCss.includes('R8 experiment'), false, 'home.css removes stale R8 experiment comment');
    assert(tokensCss.includes('@layer velvetfin.tokens'), 'tokens.css preserves cascade layer declaration');
});
