'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { HTML_SENTINEL, values, registry, mutateDto, mutateResponse } = require('../../plugin/tools/rig/e2e/server-string-corpus');

test('B5 corpus boundaries and scoped mutations preserve unrelated DTO values', () => {
    assert.equal(Object.keys(registry).length, 9, 'B5 names all nine server-string families');
    for (const [name, field] of Object.entries(registry)) {
        assert.equal(field.values.length, 13, `${name} has all 13 boundary values`);
        assert.ok(field.targets.length, `${name} documents at least one DTO target`);
    }
    assert.deepEqual(values.slice(0, 4), ['', 'x', 'Z'.repeat(300), '   ']);
    assert.equal(values[9], HTML_SENTINEL, 'the existing active safe data-GIF sentinel is used verbatim');
    assert.equal(values[11], 'http://example.invalid/fixture', 'the URL boundary is inert DTO text');
    assert.equal(values[12], 'W'.repeat(400));

    const dto = {
        Items: [{ Id: 'item-1', Type: 'Movie', ParentId: 'parent-1', Name: 'before', Overview: 'before', Genres: ['before'], Tags: ['before'], Studios: [{ Id: 'studio-1', Name: 'before' }], People: [{ Id: 'person-1', Name: 'before' }], Extra: { untouched: true } }],
        UserId: 'user-1', TotalRecordCount: 1
    };
    const original = structuredClone(dto);
    const checks = [
        ['names', 0, 'Name', 'x'], ['overviews', 0, 'Overview', 'x'],
        ['genres', 0, 'Genres', ['x']], ['studios', 0, 'Studios', [{ Id: 'studio-1', Name: 'x' }]],
        ['tags', 0, 'Tags', ['x']], ['person names', 1, 'People', [{ Id: 'person-1', Name: 'x' }]]
    ];
    for (const [field, target, property, expected] of checks) {
        const changed = mutateDto(field, dto, 1, target);
        assert.deepEqual(changed.Items[0][property], expected, `${field} mutates its registered target`);
        assert.equal(changed.Items[0].Id, 'item-1');
        assert.equal(changed.Items[0].Type, 'Movie');
        assert.equal(changed.Items[0].ParentId, 'parent-1');
        assert.equal(changed.UserId, 'user-1');
        assert.deepEqual(changed.Items[0].Extra, { untouched: true });
    }
    const view = { Items: [{ Id: 'library-1', Name: 'Library before', CollectionType: 'movies' }] };
    const changedView = mutateDto('library names', view, 1);
    assert.equal(changedView.Items[0].Name, 'x');
    assert.equal(changedView.Items[0].Id, 'library-1');
    const user = { Id: 'user-1', Name: 'Person before', Policy: { IsAdministrator: true } };
    const changedUser = mutateDto('usernames', user, 1);
    assert.equal(changedUser.Name, 'x');
    assert.equal(changedUser.Id, 'user-1');
    assert.deepEqual(changedUser.Policy, user.Policy);
    const boxSet = { Items: [
        { Id: 'movie-1', Type: 'Movie', Name: 'Unrelated item' },
        { Id: 'set-1', Type: 'BoxSet', Name: 'Collection before' }
    ] };
    const changedBoxSet = mutateDto('collection names', boxSet, 1);
    assert.equal(changedBoxSet.Items[0].Name, 'Unrelated item', 'BoxSet targeting leaves other item types untouched');
    assert.equal(changedBoxSet.Items[1].Name, 'x');
    assert.deepEqual(dto, original, 'mutator leaves its input DTO unchanged');
    assert.throws(() => mutateDto('missing', dto, 0), /Unknown server-string field/);
    assert.throws(() => mutateDto('names', dto, 13), /valueIndex/);
    assert.throws(() => mutateDto('names', dto, 0, 99), /targetIndex/);


    const scoped={Items:[{Id:'a',Type:'Movie',Name:'before',Overview:'kept'},{Id:'b',Type:'Movie',Name:'other'}],TotalRecordCount:2};
    const mutation=mutateResponse('names',scoped,1,0,{ids:['a']});
    assert.equal(mutation.dto.Items[0].Name,'x');assert.equal(mutation.dto.Items[1].Name,'other');assert.equal(scoped.Items[0].Name,'before');
    assert.equal(mutation.receipt.changedCount,1);assert.equal(mutation.receipt.matchedCount,1);assert.deepEqual(mutation.receipt.changedPaths[0].path,['Items',0,'Name']);assert.deepEqual(mutation.receipt.changedPaths[0].identityTrail,['a']);assert.notEqual(mutation.receipt.inputSha256,mutation.receipt.outputSha256);
    assert.throws(()=>mutateResponse('names',scoped,1),/explicit controlled scope/);
    assert.throws(()=>mutateResponse('names',scoped,1,0,{ids:['missing']}),error=>error.code==='VELVETFIN_CORPUS_NO_CHANGE'&&error.receipt.changedCount===0);
    assert.throws(()=>mutateResponse('names',{Items:[{Id:'a',Name:'x'}]},1,0,{ids:['a']}),error=>error.receipt.matchedCount===1&&error.receipt.changedCount===0);
    assert.throws(()=>mutateResponse('person names',dto,1,0,{ids:['item-1']}),error=>error.code==='VELVETFIN_CORPUS_NO_CHANGE');
    assert.throws(()=>mutateResponse('__proto__',dto,1,0,{ids:['item-1']}),/Unknown server-string field/);
    assert.throws(()=>{registry.names.targets[0].path[0]='Wrong';},TypeError);
    const detail={Id:'a',Type:'Movie',Name:'Before',Overview:'Before',Genres:['old'],Tags:['old'],People:[{Id:'p',Name:'Person'}],Studios:[{Id:'s',Name:'Studio'}]};
    assert.equal(mutateResponse('overviews',detail,1,1,{ids:['a']}).dto.Overview,'x');
    assert.equal(mutateResponse('person names',detail,1,0,{ids:['a']}).dto.People[0].Name,'x');
    assert.equal(mutateResponse('studios',detail,1,1,{ids:['a']}).dto.Studios[0].Name,'x');
    assert.deepEqual(mutateResponse('tags',detail,1,1,{ids:['a']}).dto.Tags,['x']);
    const genreNames=mutateResponse('genres',{Items:[{Id:'genre',Name:'Drama'}]},1,1,{ids:['genre']});assert.equal(genreNames.dto.Items[0].Name,'x');assert.equal(genreNames.receipt.valueShape,'string');
});
