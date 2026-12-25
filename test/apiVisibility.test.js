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
 * Which APIs a visitor sees, with and without an answer from the control plane.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const config = { controlPlane: { enabled: true, url: 'https://cp.example' } };
let controlPlane;

// The service reads config.json from the working directory when it loads, and util.js needs
// a database configuration, so both are stood in for here.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devportal-visibility-'));
fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify(config));
const utilPath = require.resolve('../src/utils/util');
require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: { invokeApiRequest: (...args) => controlPlane(...args) } };
process.chdir(configDir);
const { filterVisibleAPIs, getAPIAccess } = require(path.join(repoRoot, 'src/services/apiVisibilityService'));
const loadedConfig = require(fs.realpathSync(path.join(configDir, 'config.json')));
process.chdir(repoRoot);

const org = { ORG_ID: 'o1', ORGANIZATION_IDENTIFIER: 'acme' };
const visitor = () => ({ headers: {} });
const member = () => ({ headers: {}, user: { userOrg: 'acme' } });
const api = (id, visibility, info = {}) => ({ apiReferenceID: id, apiInfo: { visibility, apiType: 'REST', ...info } });
const ids = (apis) => apis.map((item) => item.apiReferenceID);
const APIS = [api('pub', 'PUBLIC'), api('priv', 'PRIVATE'), api('old', undefined)];
const noAnswer = async () => { throw Object.assign(new Error('no answer'), { statusCode: 401 }); };

test('the control plane decides which of its APIs are listed', async () => {
    controlPlane = async () => ({ list: [{ id: 'pub' }, { id: 'priv' }] });
    assert.deepEqual(ids(await filterVisibleAPIs(visitor(), org, APIS)), ['pub', 'priv']);
});

test('without an answer only public APIs are shown', async () => {
    for (const answer of [noAnswer, async () => undefined, async () => ({ code: 503 })]) {
        controlPlane = answer;
        assert.deepEqual(ids(await filterVisibleAPIs(visitor(), org, APIS)), ['pub', 'old']);
    }
    controlPlane = noAnswer;
    assert.equal((await getAPIAccess(visitor(), org, APIS[0])).allowed, true);
    assert.equal((await getAPIAccess(visitor(), org, APIS[1])).allowed, false);
});

test('a private API is shown when the control plane returns it', async () => {
    controlPlane = async (req, method, url) => ({ id: url.split('/').pop(), scopes: [] });
    assert.deepEqual(await getAPIAccess(member(), org, APIS[1]), { allowed: true, detail: { id: 'priv', scopes: [] } });
});

test('users of another organization are asked for as visitors', async () => {
    const calls = [];
    controlPlane = async (...args) => { calls.push(args[5]); return { list: [] }; };
    await filterVisibleAPIs({ headers: {}, user: { authorizedOrgs: ['other'] } }, org, APIS);
    await filterVisibleAPIs({ headers: {}, user: { authorizedOrgs: ['acme'] } }, org, APIS);
    assert.deepEqual(calls, [true, false]);
});

test('APIs outside the control plane follow their own visibility', async () => {
    controlPlane = () => assert.fail('the control plane does not know these');
    const own = [api('aws', 'PRIVATE', { gatewayVendor: 'aws' }), api(null, 'PUBLIC', { apiType: 'MCP' }), api(null, 'PRIVATE', { apiType: 'MCP' })];
    assert.deepEqual(await filterVisibleAPIs(visitor(), org, own), [own[1]]);
    assert.deepEqual(await filterVisibleAPIs(member(), org, own), own);

    loadedConfig.controlPlane.enabled = false;
    try {
        assert.deepEqual(ids(await filterVisibleAPIs(visitor(), org, APIS)), ['pub', 'old']);
        assert.deepEqual(ids(await filterVisibleAPIs(member(), org, APIS)), ['pub', 'priv', 'old']);
    } finally {
        loadedConfig.controlPlane.enabled = true;
    }
});
