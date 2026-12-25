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
 * The subscription data that the API landing page hands to its scripts.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');

const { registerHelpers } = require('../src/utils/handlebarsHelpers');

const hbs = Handlebars.create();
registerHelpers(hbs);

test('the subscription data block holds masked tokens', () => {
    const list = [{ subscriptionId: 's1', subscriptionToken: 'token-value-4417' }];
    const written = hbs.compile('{{{jsonSafePlatformSubscriptions list}}}')({ list });
    assert.doesNotMatch(written, /token-value/);
    assert.equal(JSON.parse(written)[0].maskedToken, '****4417');

    const plans = fs.readFileSync(path.join(__dirname, '..', 'src/defaultContent/pages/api-landing/partials/api-subscription-plans.hbs'), 'utf8');
    assert.doesNotMatch(plans, /{{{?json platformSubscriptions}}/);
});
