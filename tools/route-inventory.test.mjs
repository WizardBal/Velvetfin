import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inventory } from './route-inventory.mjs';

// The synthetic webpack shape is deliberately small; unrelated URLs must not
// be mistaken for registered routes. Paths retain their source-module context.
const fixture = `(self.webpackChunk=self.webpackChunk||[]).push([[1],{
1:function(e,t,n){var u=n(2),a=n(3); var x=u.APP_ROUTES,y=a.DASHBOARD_APP_ROUTES;
  var wizard=[{path:'wizard'}]; var irrelevant='#/not-a-registered-route';},
2:function(e,t,n){n.d(t,{APP_ROUTES:function(){return r}});var b=n(4);
  var r=[{path:'/*',children:b.ASYNC_USER_ROUTES.map(x=>x)}];},
3:function(e,t,n){n.d(t,{DASHBOARD_APP_ROUTES:function(){return r}});var b=n(5);
  var names={Dashboard:'dashboard'}; var r=[{path:names.Dashboard,children:b.ASYNC_ADMIN_ROUTES.map(x=>x)}];},
4:function(e,t,n){n.d(t,{ASYNC_USER_ROUTES:function(){return r}});var r=[{path:'search'},{path:'details'}];},
5:function(e,t,n){n.d(t,{ASYNC_ADMIN_ROUTES:function(){return r}});var r=[{path:'plugins'}];}
}]);`;

test('finds registered declarations with module references and hashes, not arbitrary URL strings', () => {
    const found = inventory(fixture);
    assert.equal(found.completeRouteMatrix, false);
    assert.equal(found.registrationModule, 1);
    const flat = found.sources.flatMap(source => source.paths.map(item => item.path));
    for (const name of ['wizard', '/*', 'dashboard', 'search', 'details', 'plugins']) assert.ok(flat.includes(name), name);
    assert.ok(!flat.includes('#/not-a-registered-route'));
    assert.match(found.sourceSha256, /^[0-9a-f]{64}$/);
    assert.notEqual(found.sourceSha256, inventory(fixture.replace("path:'search'", "path:'search-new' ")).sourceSha256);
});

test('fails closed on changed registration, unknown providers and dynamic route paths', () => {
    assert.throws(() => inventory(fixture.replace('a.DASHBOARD_APP_ROUTES', 'a.someOtherExport')), /registration module/);
    assert.throws(() => inventory(fixture.replace('var b=n(4)', 'var b=n(99)')), /Missing registered route module/);
    assert.throws(() => inventory(fixture.replace('ASYNC_USER_ROUTES:function', 'OTHER_EXPORT:function')), /does not export/);
    assert.throws(() => inventory(fixture.replace("path:'search'", 'path:window.dynamicRoute')), /Unresolved route path/);
    assert.throws(() => inventory(fixture.replace("path:'search'", "['path']:'search'")), /Computed route path key/);
});

test('extracts declarations from all four locally available web bundles without claiming version provenance', async t => {
    for (const version of ['12.0', '12.1', '12.2', '12.3']) {
        const base = `.test-results/rig-runtime-${version}/${version === '12.2' ? '' : 'jellyfin/'}jellyfin-web/main.jellyfin.bundle.js`;
        let source;
        try { source = await readFile(base, 'utf8'); }
        catch (error) { if (error.code === 'ENOENT') { t.skip(`Local Jellyfin ${version} bundle not provisioned`); return; } throw error; }
        const result = inventory(source);
        const paths = result.sources.flatMap(item => item.paths.map(entry => entry.path));
        for (const required of ['search', 'details', 'dashboard', 'video', 'plugins']) assert.ok(paths.includes(required), `${version}: ${required}`);
        assert.equal(result.completeRouteMatrix, false);
    }
});
