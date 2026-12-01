/*
 * Sign-in for users defined in config.json (defaultAuth.users).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { findConfigUser, isConfigAuthEnabled } = require('../src/utils/configUsers');

const USERS = [
    { username: 'admin-a', password: 'Correct-Horse-1', roles: ['admin'] },
    { username: 'member-a', password: 'Battery-Staple-2', roles: ['Internal/subscriber'] },
    { username: 'no-password' },
];
const withoutIdp = { defaultAuth: { users: USERS } };
const withIdp = { identityProvider: { clientId: 'client-1' }, defaultAuth: { users: USERS } };

test('a configured user signs in with the right password', () => {
    assert.equal(findConfigUser(withoutIdp, 'admin-a', 'Correct-Horse-1'), USERS[0]);
    assert.equal(findConfigUser(withoutIdp, 'member-a', 'Battery-Staple-2'), USERS[1]);
});

test('a wrong password or unknown user does not sign in', () => {
    assert.equal(findConfigUser(withoutIdp, 'admin-a', 'Battery-Staple-2'), undefined);
    assert.equal(findConfigUser(withoutIdp, 'admin-a', 'correct-horse-1'), undefined);
    assert.equal(findConfigUser(withoutIdp, 'nobody', 'Correct-Horse-1'), undefined);
});

test('users without a password and empty or missing values do not sign in', () => {
    assert.equal(findConfigUser(withoutIdp, 'no-password', ''), undefined);
    assert.equal(findConfigUser(withoutIdp, 'no-password', 'undefined'), undefined);
    assert.equal(findConfigUser(withoutIdp, undefined, undefined), undefined);
    assert.equal(findConfigUser(withoutIdp, 'admin-a', { length: 1 }), undefined);
});

test('configured users do not sign in when an identity provider is configured', () => {
    assert.equal(isConfigAuthEnabled(withIdp), false);
    assert.equal(findConfigUser(withIdp, 'admin-a', 'Correct-Horse-1'), undefined);
});

test('config without users signs nobody in', () => {
    assert.equal(findConfigUser({}, 'admin', 'admin'), undefined);
});
