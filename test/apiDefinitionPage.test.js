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
 * The page that shows API definitions: its viewers, and the data it hands to them.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');

const { registerHelpers } = require('../src/utils/handlebarsHelpers');

const hbs = Handlebars.create();
registerHelpers(hbs);
const render = (source, context) => hbs.compile(source)(context);
const viewer = fs.readFileSync(path.join(__dirname, '..', 'src/pages/partials/api-specification.hbs'), 'utf8')
    .replace(/{{!--[\s\S]*?--}}/g, '');

test('a definition is written into the page unchanged', () => {
    const definition = { info: { title: "Bob's API", description: '<b>a</b> & "b"\u2028</script>' } };
    for (const written of [render('{{{jsonText value}}}', { value: JSON.stringify(definition) }), render('{{{json value}}}', { value: definition })]) {
        assert.doesNotMatch(written, /[<>&'\u2028]/);
        assert.deepEqual(JSON.parse(written), definition);
    }
    assert.equal(render('{{{jsonText value}}}', {}), 'null');
});

test('data for the viewers goes through a JSON helper', () => {
    const expressions = [...viewer.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script/gi)]
        .flatMap(([, script]) => [...script.matchAll(/{{{\s*([\s\S]*?)}}}/g)].map(([, expression]) => expression));
    assert.ok(expressions.length > 0);
    assert.deepEqual(expressions.filter((expression) => !/^(json|jsonText) /.test(expression)), []);
});

test('viewer scripts have a fixed version and an integrity hash', () => {
    const assets = [...viewer.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="(https:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net)\/[^"]+)"[^>]*>/g)];
    assert.ok(assets.length > 0);
    for (const [tag, url] of assets) {
        assert.match(url, /@(\d+\.\d+\.\d+|[0-9a-f]{40})\//, url);
        assert.match(tag, /integrity="sha384-[A-Za-z0-9+/=]{64}" crossorigin="anonymous"/, url);
    }
});
