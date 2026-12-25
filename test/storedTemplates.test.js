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
 * Templates that organizations store in the portal: theme partials, layouts and API
 * landing pages.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');

const { registerHelpers } = require('../src/utils/handlebarsHelpers');
const { renderStoredTemplate } = require('../src/utils/storedTemplates');

const DEFAULT_CONTENT = path.join(__dirname, '..', 'src', 'defaultContent');
const PARTIALS = {
    header: 'partials/header.hbs',
    footer: 'partials/footer.hbs',
    'delete-confirmation': '../pages/partials/delete-confirmation.hbs',
};
const read = (file) => fs.readFileSync(path.join(DEFAULT_CONTENT, file), 'utf8');

registerHelpers(Handlebars);
test.beforeEach(() => {
    for (const [name, file] of Object.entries(PARTIALS)) Handlebars.registerPartial(name, read(file));
});

test('the default theme files render the same when they are stored', () => {
    const profile = { firstName: "Ann O'Brien", email: 'ann@example.com' };
    const context = { baseUrl: '/ACME/views/default', devportalMode: 'DEFAULT', showApiWorkflowsNav: true, profile, body: '<p>{{page}}</p>', portalConfigs: { reoClientID: 'abc', showMaintenanceBanner: true, maintenanceBannerText: 'Back soon' } };
    const landing = { ...context, apiMetadata: { apiInfo: { apiType: 'REST' } }, scopes: [{ key: 'read' }], resources: { serverDetails: { productionURL: 'https://api.example.com', sandboxURL: '' }, endpoints: [{ path: '/pets', methods: [{ method: 'GET', summary: 'List' }] }] } };
    const files = {
        'partials/header.hbs': context,
        'pages/home/partials/home.hbs': context,
        'layout/main.hbs': context,
        'pages/api-landing/partials/api-default.hbs': landing,
        'pages/llms-txt/partials/llms-txt.hbs': { orgName: 'ACME', restAPIs: [{ apiHandle: 'a', apiInfo: { apiName: 'A', apiVersion: '1' } }] },
    };
    for (const [file, data] of Object.entries(files)) {
        assert.equal(renderStoredTemplate(read(file), data), Handlebars.compile(read(file))(data), file);
    }
});

test('expressions, blocks and helpers work', () => {
    const data = { items: [{ name: 'a' }, { name: 'b' }], type: 'REST', html: '<b>x</b>' };
    assert.equal(renderStoredTemplate('{{#each items}}{{@index}}{{name}}{{/each}}{{#if (eq type "REST")}}!{{else}}?{{/if}}', data), '0a1b!');
    assert.equal(renderStoredTemplate('{{html}} {{{html}}} {{missing}}', data), '&lt;b&gt;x&lt;/b&gt; <b>x</b> ');
});

test('syntax beyond that is not supported', () => {
    const nested = '{{#each items}}'.repeat(5) + 'x' + '{{/each}}'.repeat(5);
    for (const source of ['{{#*inline "a"}}x{{/inline}}', '{{> api-doc }}', '{{> (lookup . "type") }}', '{{log "x"}}', '{{unknown "x"}}', nested, '{{#each']) {
        assert.throws(() => renderStoredTemplate(source, { items: [1], type: 'header' }), undefined, source);
    }
});

test('helpers read the values of the data they are given', () => {
    const render = (source) => renderStoredTemplate(source, { list: ['a'], name: 'x', text: 'abc' });
    assert.equal(render('{{getValue this "name"}} {{getValue list "0"}} {{contains list "a"}} {{contains text "b"}}'), 'x a true true');
    assert.equal(render('[{{getValue list "map"}}{{getValue this "missing"}}{{getValue missing "a"}}]'), '[]');
    assert.equal(render('{{contains this "x"}} {{contains missing "x"}}'), 'false false');
});

test('shared partials are included, but a partial does not include itself', () => {
    assert.equal(renderStoredTemplate('<b>{{> footer }}</b>', {}), `<b>${Handlebars.compile('{{> footer }}')({})}</b>`);
    Handlebars.registerPartial('header', (context) => renderStoredTemplate('{{> header }}', context));
    assert.throws(() => renderStoredTemplate('{{> header }}', {}), /includes itself/);
});
