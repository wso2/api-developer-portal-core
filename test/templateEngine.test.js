/*
 * Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
 *
 * Choreo Labs licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/*
 * Page rendering: templates stored per organization, and partials that belong to a request.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const engine = require('../src/utils/templateEngine');

const DEFAULT_CONTENT = path.join(__dirname, '..', 'src', 'defaultContent');
const read = (file) => fs.readFileSync(path.join(DEFAULT_CONTENT, file), 'utf8');
const context = { baseUrl: '/ACME/views/default', devportalMode: 'DEFAULT', profile: null, showApiWorkflowsNav: true };
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('the default header, home and layout render the same when they are stored', () => {
    for (const [name, file] of [['header', 'partials/header.hbs'], ['home', 'pages/home/partials/home.hbs']]) {
        assert.equal(engine.renderStoredMarkup(read(file), context), engine.renderPortalTemplate(read(file), context), name);
    }
    const squash = (html) => html.replace(/\s+/g, ' ');
    const layout = read('layout/main.hbs');
    const data = { portalConfigs: { reoClientID: 'abc123', showMaintenanceBanner: true, maintenanceBannerText: 'Back soon' } };
    const stored = engine.renderStoredMarkup(layout, data, '<p>page</p>');
    assert.equal(squash(stored), squash(engine.renderPortalTemplate(layout, { ...data, body: '<p>page</p>' })));
    assert.match(stored, /<p>page<\/p>/);
});

test('the default landing page and llms.txt render the same when they are stored', () => {
    const files = {
        'pages/api-landing/partials/api-default.hbs': { ...context, apiMetadata: { apiInfo: { apiType: 'REST' } }, scopes: [{ key: 'read' }], resources: { serverDetails: { productionURL: 'https://api.example.com', sandboxURL: '' }, endpoints: [{ path: '/pets', methods: [{ method: 'GET', summary: 'List' }] }] } },
        'pages/llms-txt/partials/llms-txt.hbs': { orgName: 'ACME', restAPIs: [{ apiHandle: 'a', apiInfo: { apiName: 'A', apiVersion: '1' } }] },
    };
    for (const [file, data] of Object.entries(files)) {
        assert.equal(engine.renderStoredText(read(file), data), engine.renderPortalTemplate(read(file), data), file);
    }
});

test('a landing page can include the shared partials', () => {
    assert.equal(engine.renderStoredText('<b>{{> footer }}</b>', context), `<b>${engine.renderPortalTemplate('{{> footer }}', context)}</b>`);
});

test('a stored template reads only the data it is given', () => {
    const render = (source) => engine.renderStoredText(source, { list: ['a'], name: 'x' });
    assert.equal(render('{{getValue list "map"}}{{getValue this "missing"}}'), '');
    assert.equal(render('{{contains this "x"}}'), 'false');
    assert.equal(render('{{getValue this "name"}} {{contains list "a"}}'), 'x true');
    assert.equal(render('{{getValue list "0"}} {{contains name "x"}} {{contains missing "x"}}[{{getValue missing "a"}}]'), 'a true false[]');
});

test('stored templates support expressions, blocks and helpers, and nothing beyond that', () => {
    const data = { items: [{ name: 'a' }, { name: 'b' }], type: 'REST' };
    assert.equal(engine.renderStoredText('{{#each items}}{{@index}}{{name}}{{/each}}{{#if (eq type "REST")}}!{{/if}}', data), '0a1b!');
    assert.equal(engine.renderStoredText('{{html}} {{{html}}} {{missing}}', { html: '<b>x</b>' }), '&lt;b&gt;x&lt;/b&gt; <b>x</b> ');
    const nested = '{{#each items}}'.repeat(5) + 'x' + '{{/each}}'.repeat(5);
    for (const source of ['{{#*inline "a"}}x{{/inline}}', '{{> api-doc }}', '{{> (lookup . "type") }}', '{{log "x"}}', '{{unknown "x"}}', '{{@partial-block}}', nested]) {
        assert.throws(() => engine.renderStoredText(source, data), undefined, source);
    }
});

test('a stored theme partial is checked as rendered', () => {
    const portalHeader = engine.renderPortalTemplate('{{> header }}', context);
    const render = (source) => engine.storedPartial('header', source)(context);
    assert.equal(render('<header>{{baseUrl}}</header>'), '<header>/ACME/views/default</header>');
    for (const source of [
        '<script>x()</script>',
        '<button onclick="x()">x</button>',
        '<div title="{{> footer }}"></div>',
        '{{#each',
    ]) {
        assert.equal(render(source), portalHeader, source);
    }
});

test('a stored header that includes the header gets the portal one', () => {
    const html = engine.storedPartial('header', '<b>mine</b>{{> header }}')(context);
    assert.equal(html, '<b>mine</b>' + engine.renderPortalTemplate('{{> header }}', context));
});

test('partials belong to the request that set them', async () => {
    const page = '{{> header }}';
    const portalHeader = engine.renderPortalTemplate(page, context);
    const request = (name, delay) => engine.runWithPartials({ header: () => name }, async () => {
        await pause(delay);
        const first = engine.renderPortalTemplate(page, context);
        await pause(5);
        return [first, engine.renderPortalTemplate(page, context)];
    });
    const results = await Promise.all([request('one', 10), request('two', 2), request('three', 6)]);
    assert.deepEqual(results, [['one', 'one'], ['two', 'two'], ['three', 'three']]);
    assert.equal(engine.renderPortalTemplate(page, context), portalHeader);
});

test('partials for one render win and stay in that render', () => {
    const portalHeader = engine.renderPortalTemplate('{{> header }}', context);
    assert.equal(engine.renderPortalTemplate('[{{> header }}]', context, { header: () => '' }), '[]');
    assert.equal(engine.renderPortalTemplate('{{> header }}', context), portalHeader);
});

test('a partial given as a function is inserted as it is', () => {
    const html = engine.renderPortalTemplate('{{> api-doc }}', { baseUrl: 'x' }, { 'api-doc': () => '<p>{{baseUrl}} {{token}}</p>' });
    assert.equal(html, '<p>{{baseUrl}} {{token}}</p>');
});

test('shared partials are there on the first render', () => {
    const file = require.resolve('../src/utils/templateEngine');
    const loaded = require.cache[file];
    delete require.cache[file];
    try {
        assert.match(require(file).renderStoredText('<b>{{> footer }}</b>', context), /<b><footer/);
    } finally {
        require.cache[file] = loaded;
    }
});
