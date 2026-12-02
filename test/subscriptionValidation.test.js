/*
 * Resolving subscriptions for subscribing, changing plan, unsubscribing and generating keys.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    createSubscriptionValidator,
    isPaidPolicy,
    getRequestUserId,
    getApiReferenceId,
} = require('../src/services/subscriptionValidation');

const ORG = '9a718ae2-c626-4c62-866a-f0b7cb32e2ae';
const OWNER = 'user-owner';
const OTHER_USER = 'user-other';
const APP = '2e439baa-f910-4ae4-aeee-23db78b4cf8d';
const API = 'd3206d34-ef2e-4dcf-984a-3a5a720df9c1';
const OTHER_API = '102c1099-eba1-4770-a17b-9f3308165e1f';
const BRONZE = '0364f626-8f21-40cd-8e81-5c8a6e015aca';
const GOLD = '06baacc9-4313-48c4-a56f-99cbcef3db72';
const PAID = '7f1d4c2a-0000-4000-8000-000000000001';
const MISSING = '00000000-0000-0000-0000-000000000000';
const SUB = 'efce7285-23e1-44a7-97aa-9bb907956120';

const POLICIES = {
    [BRONZE]: { POLICY_ID: BRONZE, POLICY_NAME: 'Bronze', BILLING_PLAN: 'FREE' },
    [GOLD]: { POLICY_ID: GOLD, POLICY_NAME: 'Gold', BILLING_PLAN: 'FREE' },
    [PAID]: { POLICY_ID: PAID, POLICY_NAME: 'Premium', BILLING_PLAN: 'COMMERCIAL' },
};

// API offers Bronze and Premium; Gold exists in the organization but belongs to another API.
const LINKS = new Set([`${API}:${BRONZE}`, `${API}:${PAID}`, `${OTHER_API}:${GOLD}`]);

const APIS = {
    [API]: { API_ID: API, REFERENCE_ID: '6aab862c6d3525201471a260' },
    [OTHER_API]: { API_ID: OTHER_API, REFERENCE_ID: null },
};

function makeValidator({ subscriptions = [] } = {}) {
    const adminDao = {
        getApplication: async (orgID, appID, userID) =>
            (orgID === ORG && appID === APP && userID === OWNER ? { APP_ID: APP } : null),
        getAPIById: async (orgID, apiID) => (orgID === ORG ? APIS[apiID] || null : null),
        getSubscriptionPolicyById: async (orgID, policyID) => (orgID === ORG ? POLICIES[policyID] || null : null),
        getSubscription: async (orgID, subID) => subscriptions.find((s) => s.SUB_ID === subID) || null,
        getAppApiSubscription: async (orgID, appID, apiID) =>
            subscriptions.filter((s) => s.APP_ID === appID && s.API_ID === apiID),
        getApplications: async (orgID, userID) =>
            (orgID === ORG && userID === OWNER ? [{ APP_ID: APP }] : []),
        getSubscriptionsForApplications: async (orgID, appIDs, apiID) =>
            subscriptions.filter((s) => appIDs.includes(s.APP_ID) && (!apiID || s.API_ID === apiID)),
    };
    const apiDao = {
        getAPISubscriptionPolicyLink: async (apiID, policyID) =>
            (LINKS.has(`${apiID}:${policyID}`) ? { API_ID: apiID, POLICY_ID: policyID } : null),
    };
    return createSubscriptionValidator({ adminDao, apiDao });
}

const subscribe = (validator, overrides = {}) => validator.resolveFreeSubscription({
    orgID: ORG, userID: OWNER, applicationID: APP, apiID: API, policyID: BRONZE, ...overrides,
});

test('a plan the API offers resolves, with the name and reference taken from the records', async () => {
    const result = await subscribe(makeValidator());
    assert.equal(result.policyName, 'Bronze');
    assert.equal(result.apiReferenceID, '6aab862c6d3525201471a260');
});

test('a plan that belongs to another API is rejected', async () => {
    await assert.rejects(subscribe(makeValidator(), { policyID: GOLD }), { statusCode: 400 });
});

test('a plan id that does not exist is rejected', async () => {
    await assert.rejects(subscribe(makeValidator(), { policyID: MISSING }), { statusCode: 400 });
});

test('a missing or empty plan id is rejected', async () => {
    await assert.rejects(subscribe(makeValidator(), { policyID: undefined }), { statusCode: 400 });
    await assert.rejects(subscribe(makeValidator(), { policyID: ' ' }), { statusCode: 400 });
});

test('a plan name in place of a plan id is rejected', async () => {
    await assert.rejects(subscribe(makeValidator(), { policyID: 'Gold' }), { statusCode: 400 });
});

test('a paid plan is not subscribed through the subscribe endpoint', async () => {
    await assert.rejects(subscribe(makeValidator(), { policyID: PAID }), {
        statusCode: 400,
        message: 'Payment required',
    });
});

test('another user\'s application is not found', async () => {
    await assert.rejects(subscribe(makeValidator(), { userID: OTHER_USER }), { statusCode: 404 });
});

test('a request without a user id is not matched to any application', async () => {
    await assert.rejects(subscribe(makeValidator(), { userID: '' }), { statusCode: 404 });
});

test('an API outside the organization is not found', async () => {
    await assert.rejects(subscribe(makeValidator(), { apiID: '11111111-1111-1111-1111-111111111111' }), { statusCode: 404 });
});

test('unsubscribing requires the subscription to belong to the named application', async () => {
    const validator = makeValidator({
        subscriptions: [{ SUB_ID: SUB, APP_ID: '33333333-3333-3333-3333-333333333333', API_ID: API }],
    });
    await assert.rejects(
        validator.requireOwnedSubscription({ orgID: ORG, userID: OWNER, subscriptionID: SUB, applicationID: APP }),
        { statusCode: 404 },
    );
});

test('unsubscribing requires the subscription\'s application to be the user\'s', async () => {
    const validator = makeValidator({ subscriptions: [{ SUB_ID: SUB, APP_ID: APP, API_ID: API }] });
    await assert.rejects(
        validator.requireOwnedSubscription({ orgID: ORG, userID: OTHER_USER, subscriptionID: SUB }),
        { statusCode: 404 },
    );
    const own = await validator.requireOwnedSubscription({ orgID: ORG, userID: OWNER, subscriptionID: SUB });
    assert.equal(own.apiReferenceID, '6aab862c6d3525201471a260');
});

test('key generation uses the stored plan', async () => {
    const validator = makeValidator({ subscriptions: [{ SUB_ID: SUB, APP_ID: APP, API_ID: API, POLICY_ID: BRONZE }] });
    const result = await validator.resolveKeyGenerationPlan({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: API });
    assert.equal(result.policyName, 'Bronze');
});

test('key generation is refused when the application is not subscribed', async () => {
    await assert.rejects(
        makeValidator().resolveKeyGenerationPlan({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: API }),
        { statusCode: 400 },
    );
});

test('key generation is refused for a stored plan the API does not offer', async () => {
    const validator = makeValidator({ subscriptions: [{ SUB_ID: SUB, APP_ID: APP, API_ID: API, POLICY_ID: MISSING }] });
    await assert.rejects(
        validator.resolveKeyGenerationPlan({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: API }),
        { statusCode: 400 },
    );
});

test('key generation for a paid plan needs an active payment', async () => {
    const unpaid = makeValidator({ subscriptions: [{ SUB_ID: SUB, APP_ID: APP, API_ID: API, POLICY_ID: PAID, PAYMENT_STATUS: null }] });
    await assert.rejects(
        unpaid.resolveKeyGenerationPlan({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: API }),
        { statusCode: 400, message: 'Payment required' },
    );
    const paid = makeValidator({ subscriptions: [{ SUB_ID: SUB, APP_ID: APP, API_ID: API, POLICY_ID: PAID, PAYMENT_STATUS: 'ACTIVE' }] });
    const result = await paid.resolveKeyGenerationPlan({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: API });
    assert.equal(result.policyName, 'Premium');
});

test('key generation ignores cancelled or pending subscriptions', async () => {
    const validator = makeValidator({
        subscriptions: [{ SUB_ID: SUB, APP_ID: APP, API_ID: API, POLICY_ID: PAID, PAYMENT_STATUS: 'CANCELED' }],
    });
    await assert.rejects(
        validator.resolveKeyGenerationPlan({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: API }),
        { statusCode: 400 },
    );
});

test('a plan is paid unless its billing plan is FREE', () => {
    assert.equal(isPaidPolicy({ BILLING_PLAN: 'FREE' }), false);
    assert.equal(isPaidPolicy({ BILLING_PLAN: 'free' }), false);
    assert.equal(isPaidPolicy({}), false);
    assert.equal(isPaidPolicy({ BILLING_PLAN: 'COMMERCIAL' }), true);
});

test('the user id comes from the token, then the session', () => {
    assert.equal(getRequestUserId({ sub: 'from-token', user: { sub: 'from-session' } }), 'from-token');
    assert.equal(getRequestUserId({ user: { sub: 'from-session' } }), 'from-session');
    assert.equal(getRequestUserId({}), '');
});

test('the API reference falls back to the portal id', () => {
    assert.equal(getApiReferenceId(APIS[API]), '6aab862c6d3525201471a260');
    assert.equal(getApiReferenceId(APIS[OTHER_API]), OTHER_API);
});

const OTHER_APP = '33333333-3333-3333-3333-333333333333';
const LISTED = [
    { SUB_ID: SUB, APP_ID: APP, API_ID: API, POLICY_ID: BRONZE },
    { SUB_ID: '44444444-4444-4444-4444-444444444444', APP_ID: OTHER_APP, API_ID: API, POLICY_ID: BRONZE },
    { SUB_ID: '55555555-5555-5555-5555-555555555555', APP_ID: APP, API_ID: OTHER_API, POLICY_ID: GOLD },
];
const ids = (rows) => rows.map((r) => r.SUB_ID).sort();

test('listing by API returns only subscriptions of the user\'s applications', async () => {
    const rows = await makeValidator({ subscriptions: LISTED }).listOwnedSubscriptions({ orgID: ORG, userID: OWNER, apiID: API });
    assert.deepEqual(ids(rows), [SUB]);
});

test('listing without filters returns all subscriptions of the user\'s applications', async () => {
    const rows = await makeValidator({ subscriptions: LISTED }).listOwnedSubscriptions({ orgID: ORG, userID: OWNER });
    assert.deepEqual(ids(rows), ids([LISTED[0], LISTED[2]]));
});

test('listing by application needs the application to be the user\'s', async () => {
    const validator = makeValidator({ subscriptions: LISTED });
    await assert.rejects(validator.listOwnedSubscriptions({ orgID: ORG, userID: OWNER, applicationID: OTHER_APP }), { statusCode: 404 });
    const rows = await validator.listOwnedSubscriptions({ orgID: ORG, userID: OWNER, applicationID: APP, apiID: OTHER_API });
    assert.deepEqual(ids(rows), [LISTED[2].SUB_ID]);
});

test('a user with no applications gets an empty list', async () => {
    const rows = await makeValidator({ subscriptions: LISTED }).listOwnedSubscriptions({ orgID: ORG, userID: OTHER_USER, apiID: API });
    assert.deepEqual(rows, []);
});

test('reading a subscription of another user\'s application is not found', async () => {
    const validator = makeValidator({ subscriptions: LISTED });
    await assert.rejects(
        validator.requireOwnedSubscription({ orgID: ORG, userID: OWNER, subscriptionID: LISTED[1].SUB_ID }),
        { statusCode: 404 },
    );
});
