'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const { featuredGesturePoint, featuredSlideChanged } = require('../../plugin/tools/rig/e2e/journeys-extra');

const evaluate = (fn, argument, globals) => vm.runInNewContext(`(${fn})(argument)`, { argument, ...globals });

test('J06 never counts a departed Home route or a missing slide as rotation', () => {
    const route = 'https://jellyfin.test/web/#/home';
    const argument = { route, previous: 'first' };
    const observed = (href, id) => evaluate(featuredSlideChanged, argument, {
        location: { href }, document: { querySelector: () => id ? { dataset: { id } } : null }
    });
    assert.throws(() => observed(route.replace('home', 'details'), undefined), /left the original Home route/);
    assert.equal(observed(route), false);
    assert.equal(observed(route, 'first'), false);
    assert.equal(observed(route, 'second'), true);
});

test('J06 selects a neutral gesture path on the current slide, with room in either direction', () => {
    const body = { getBoundingClientRect: () => ({ top: 100, bottom: 140 }) };
    const stage = { getBoundingClientRect: () => ({ left: 15, right: 300 }) };
    const neutral = { closest: selector => selector === '.mqh-slide' ? slide : null };
    const chrome = { closest: () => null }, action = { closest: () => action };
    const slide = {
        querySelector: () => body, closest: () => stage,
        contains: target => target === neutral || target === action
    };
    const hero = {
        querySelector: () => slide, contains: target => target === chrome || slide.contains(target),
        getBoundingClientRect: () => ({ left: 15, right: 300, top: 80, bottom: 155 })
    };
    const hit = (x, y) => x < 20 || x > 285 ? null : y < 95 ? chrome : y < 114 ? action : neutral;
    const document = { querySelector: () => hero, elementFromPoint: hit };
    for (const distance of [-80, 80]) {
        const point = evaluate(featuredGesturePoint, distance, { document, innerWidth: 320, innerHeight: 210 });
        assert(point);
        assert.equal(hit(point.x, point.y), neutral);
        assert.equal(hit(point.x + distance / 2, point.y), neutral);
        assert.equal(hit(point.x + distance, point.y), neutral);
    }
    const tap = evaluate(featuredGesturePoint, 0, { document, innerWidth: 320, innerHeight: 210 });
    assert.equal(hit(tap.x, tap.y), chrome);
    document.elementFromPoint = () => action;
    assert.equal(evaluate(featuredGesturePoint, 0, { document, innerWidth: 320, innerHeight: 210 }), null);
});
