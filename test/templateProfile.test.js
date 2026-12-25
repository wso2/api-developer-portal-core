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
 * The `profile` object page templates and theme partials receive.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Handlebars = require('handlebars');

const { toTemplateProfile, TEMPLATE_PROFILE_FIELDS } = require('../src/utils/templateProfile');

const SRC = path.join(__dirname, '..', 'src');

const sessionUser = () => ({
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane@example.com',
    imageURL: 'https://example.com/jane.png',
    isAdmin: true,
    isSuperAdmin: false,
    userOrg: 'org-a',
    authorizedOrgs: ['org-a'],
    view: 'default',
    returnTo: '/orga/views/default',
    accessToken: 'session-value-1',
    refreshToken: 'session-value-2',
    idToken: 'session-value-3',
    exchangeToken: 'session-value-4',
    sub: 'user-1',
});

test('keeps only the display fields', () => {
    assert.deepEqual(toTemplateProfile(sessionUser()), {
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
        imageURL: 'https://example.com/jane.png',
        isAdmin: true,
    });
});

test('every returned key is in the field list', () => {
    const user = { ...sessionUser(), extra: 'x', nested: { a: 1 } };
    for (const key of Object.keys(toTemplateProfile(user))) {
        assert.ok(TEMPLATE_PROFILE_FIELDS.includes(key), key);
    }
});

test('falls back to picture when imageURL is missing', () => {
    const user = { ...sessionUser(), picture: 'p.png' };
    delete user.imageURL;
    assert.equal(toTemplateProfile(user).imageURL, 'p.png');
});

test('returns null when there is no user', () => {
    assert.equal(toTemplateProfile(null), null);
    assert.equal(toTemplateProfile(undefined), null);
    assert.equal(toTemplateProfile('user'), null);
});

test('a header partial sees only the display fields', () => {
    const user = sessionUser();
    const hbs = Handlebars.create();
    hbs.registerPartial('header',
        '{{profile.firstName}}|{{profile.accessToken}}|{{profile.refreshToken}}|{{profile.idToken}}|{{profile.exchangeToken}}|{{profile.authorizedOrgs}}');
    const html = hbs.compile('{{> header profile=profile}}')({ profile: toTemplateProfile(user) });
    assert.equal(html, 'Jane|||||');
});

const listJsFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'scripts' ? [] : listJsFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
});

test('server code does not hand req.user to templates as profile', () => {
    const pattern = /profile\s*[:=]\s*(req\.isAuthenticated\(\)\s*\?\s*)?req\.user\s*([,;:]|\|\||$)/m;
    const offenders = listJsFiles(SRC).filter((file) => pattern.test(fs.readFileSync(file, 'utf8')));
    assert.deepEqual(offenders.map((f) => path.relative(SRC, f)), []);
});

test('shared page renderers pass profile through toTemplateProfile', () => {
    const source = fs.readFileSync(path.join(SRC, 'utils', 'util.js'), 'utf8');
    const bodyOf = (name) => {
        const start = source.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
        assert.ok(start >= 0, name);
        return source.slice(start, source.indexOf('\n}\n', start));
    };
    // The renderers get their contexts from pageContexts, directly or through renderPortalPage.
    assert.match(bodyOf('pageContexts'), /toTemplateProfile\(templateContent\.profile\)/);
    assert.match(bodyOf('renderPortalPage'), /pageContexts\(templateContent\)/);
    for (const name of ['renderTemplate', 'renderTemplateFromAPI', 'renderGivenTemplate']) {
        assert.match(bodyOf(name), /pageContexts\(templateContent\)|renderPortalPage\(/, name);
        assert.doesNotMatch(bodyOf(name), /profile: templateContent\.profile/, name);
    }
});
