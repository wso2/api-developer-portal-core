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
 * The REST API definition page uses the viewer kept in this repository, at a known version.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { renderThemablePage } = require('./helpers/render');

const SRC = path.join(__dirname, '..', 'src');
const VIEWER = path.join(SRC, 'scripts', 'stoplight-elements', 'web-components.min.js');
const VIEWER_SHA256 = '3a7b02e9b69e9630c1593e935ec94760d82f0d6290e72f41c5bddd9836332167';

function renderSpecPage() {
    return renderThemablePage('pages/docs', {
        baseUrl: '/ACME/views/default',
        baseDocUrl: '/ACME/views/default/api/sample',
        apiType: 'REST',
        apiName: 'Sample',
        isAPIDefinition: true,
        swagger: JSON.stringify({ openapi: '3.0.3', info: { title: 'Sample', version: '1.0.0' }, paths: {} }),
        docTypes: [{ type: 'Specification' }],
        devportalMode: 'DEFAULT',
        profile: null,
    }).html;
}

test('the REST definition page loads the viewer from the portal', () => {
    const html = renderSpecPage();
    assert.match(html, /<elements-api /);
    assert.doesNotMatch(html, /https?:\/\/[^"']*@stoplight\/elements/);

    const assets = [...html.matchAll(/(?:src|href)="\/technical-scripts\/(stoplight-elements\/[^"]+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(assets.map((f) => path.extname(f)).sort(), ['.css', '.js']);
    for (const file of assets) {
        assert.ok(fs.existsSync(path.join(SRC, 'scripts', file)), `missing ${file}`);
    }
});

test('the viewer is the version described in its README', () => {
    // Follow src/scripts/stoplight-elements/README.md when updating the bundle.
    const actual = crypto.createHash('sha256').update(fs.readFileSync(VIEWER)).digest('hex');
    assert.strictEqual(actual, VIEWER_SHA256);
});

test('the viewer shows links in descriptions as links', () => {
    // The embed step is one plugin in the Markdown pipeline, right after the schema step.
    const source = fs.readFileSync(VIEWER, 'utf8');
    assert.ok(source.includes(',HE)).use(e.rehypePlugins||[])'));
    assert.ok(!source.includes('.use(BE)'));
});
