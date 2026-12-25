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
 * Values written into scripts, data attributes and inline handlers of the pages.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');

const { registerHelpers } = require('../src/utils/handlebarsHelpers');

const SRC = path.join(__dirname, '..', 'src');
const hbs = Handlebars.create();
registerHelpers(hbs);
const render = (source, context) => hbs.compile(source)(context);

const templates = (dir = SRC) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return templates(file);
    return entry.name.endsWith('.hbs') ? [file] : [];
});
const readTemplate = (file) => fs.readFileSync(file, 'utf8').replace(/{{!--[\s\S]*?--}}/g, '');
const name = (file) => path.relative(SRC, file);

// Text that has a meaning of its own in HTML, attributes and JavaScript.
const TEXT = '</script> & "it\'s" \\ <b>\u2028 \n);';

test('json and jsonText write text that reads back unchanged', () => {
    const asJson = render('{{{json value}}}', { value: { text: TEXT } });
    const asText = render('{{{jsonText value}}}', { value: JSON.stringify({ text: TEXT }) });
    for (const written of [asJson, asText]) {
        assert.doesNotMatch(written, /[<>&'\u2028]/);
        assert.deepEqual(JSON.parse(written), { text: TEXT });
    }
});

test('json and jsonText handle empty values', () => {
    assert.equal(render('{{{json value}}}', { value: '' }), '""');
    assert.equal(render('{{{json value}}}', { value: 0 }), '0');
    assert.equal(render('{{{json value}}}', {}), '');
    assert.equal(render('{{{jsonText value}}}', {}), 'null');
    assert.equal(render('{{{jsonText value}}}', { value: { a: 1 } }), '{"a":1}');
});

test('jsString keeps a value inside its quotes', () => {
    const attribute = render('{{jsString value}}', { value: TEXT });
    assert.doesNotMatch(attribute, /['"<>&\n();]/);
    assert.equal(new Function(`return '${attribute}'`)(), TEXT);
    assert.equal(render('{{jsString value}}', { value: 'plan-1.0/Gold' }), 'plan-1.0/Gold');
    assert.equal(render('{{jsString value}}', {}), '');
});

test('the subscription data block holds masked tokens', () => {
    const list = [{ subscriptionId: 's1', subscriptionToken: 'token-value-4417', subscriptionPlanName: '</script>' }];
    const written = render('{{{jsonSafePlatformSubscriptions list}}}', { list });
    assert.doesNotMatch(written, /token-value|</);
    assert.equal(JSON.parse(written)[0].maskedToken, '****4417');

    const plans = readTemplate(path.join(SRC, 'defaultContent/pages/api-landing/partials/api-subscription-plans.hbs'));
    assert.doesNotMatch(plans, /{{{?json platformSubscriptions}}/);
});

test('every value in an inline handler goes through a helper for scripts', () => {
    const offenders = [];
    for (const file of templates()) {
        for (const [, , handler] of readTemplate(file).matchAll(/\son[a-z]+\s*=\s*(["'])((?:{{[\s\S]*?}}|(?!\1)[\s\S])*)\1/gi)) {
            for (const [, expression] of handler.matchAll(/{{(?!{)\s*([\s\S]*?)}}/g)) {
                const isBlock = /^([#/^]|else\b)/.test(expression);
                const isFlag = /(^|\/)isProduction$/.test(expression);
                if (!isBlock && !isFlag && !/^(jsString|json) /.test(expression)) offenders.push(`${name(file)}: {{${expression}}}`);
            }
        }
    }
    assert.deepEqual(offenders, []);
});

test('unescaped values in script blocks go through a JSON helper', () => {
    const offenders = [];
    for (const file of templates()) {
        for (const [, script] of readTemplate(file).matchAll(/<script\b[^>]*>([\s\S]*?)<\/script/gi)) {
            for (const [, expression] of script.matchAll(/{{{\s*([\s\S]*?)}}}/g)) {
                if (!/^(json|jsonText|jsonSafePlatformSubscriptions) /.test(expression)) offenders.push(`${name(file)}: {{{${expression}}}}`);
            }
        }
    }
    assert.deepEqual(offenders, []);
});

test('viewer scripts have a fixed version and an integrity hash', () => {
    const viewer = readTemplate(path.join(SRC, 'pages/partials/api-specification.hbs'));
    const assets = [...viewer.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="(https:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net)\/[^"]+)"[^>]*>/g)];
    assert.ok(assets.length > 0);
    for (const [tag, url] of assets) {
        assert.match(url, /@(\d+\.\d+\.\d+|[0-9a-f]{40})\//, url);
        assert.match(tag, /integrity="sha384-[A-Za-z0-9+/=]{64}" crossorigin="anonymous"/, url);
    }
});
