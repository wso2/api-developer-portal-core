/*
 * Paid checkout: the plan must be offered on the API, and the API reference and plan
 * name sent on to the control plane come from the database. Registration subscribes to
 * the plan that was paid for.
 * monetizationService is loaded with stubbed DAOs, Stripe and database.
 */
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const ORG = 'org-1';

const APIS = { 'api-basic': { API_ID: 'api-basic', REFERENCE_ID: 'ref-basic' }, 'api-premium': { API_ID: 'api-premium', REFERENCE_ID: 'ref-premium' } };
const paidPolicy = (id, name) => ({
    POLICY_ID: id, POLICY_NAME: name, BILLING_PLAN: 'COMMERCIAL', PRICING_MODEL: 'FLAT',
    PRICING_METADATA: { external: { priceId: `price-${id}` } },
});
const withValues = (row) => ({ ...row, dataValues: row });
const POLICIES = { 'cheap': withValues(paidPolicy('cheap', 'Cheap')), 'premium': withValues(paidPolicy('premium', 'Premium')) };
// Plans offered per API (DP_API_SUBSCRIPTION_POLICY).
const OFFERED = new Set(['api-basic:cheap', 'api-premium:premium']);

let checkoutRequests;
let createdRows;
let cpRequests;
let billingUpdates;
// Plan on the subscription row; the paid session is for 'cheap'.
let rowPolicyId;
beforeEach(() => { checkoutRequests = []; createdRows = []; cpRequests = []; billingUpdates = []; rowPolicyId = 'cheap'; });

const stubs = {
    'db/sequelize': { transaction: async (fn) => fn({}) },
    'config/logger': { error() {}, warn() {}, info() {}, debug() {} },
    'dao/admin': {
        getAPIById: async (orgId, apiId) => APIS[apiId] || null,
        getSubscriptionPolicyById: async (orgId, policyId) => POLICIES[policyId] || null,
        getApplication: async (orgId, appId, userId) => (appId === 'app-1' && userId === 'alice' ? { APP_ID: appId, CREATED_BY: userId } : null),
        findSubscriptionByUniqueKey: async () => null,
        createSubscription: async (orgId, values) => { createdRows.push(values); return { SUB_ID: 'sub-1' }; },
        updateBillingFields: async (orgId, subId, fields) => { billingUpdates.push(fields); return 1; },
        getSubscription: async (orgId, subId) => (subId === 'sub-1'
            ? { SUB_ID: 'sub-1', APP_ID: 'app-1', API_ID: 'api-basic', POLICY_ID: rowPolicyId, PAYMENT_STATUS: 'PENDING', CHECKOUT_SESSION_ID: 'cs-1' }
            : null),
        getApplicationKeyMapping: async (orgId, appId, shared) => (shared ? [] : [{ dataValues: { CP_APP_REF: 'cp-app-1' } }]),
        getApplicationAPIMapping: async () => [],
        createApplicationKeyMapping: async () => ({}),
    },
    'dao/apiMetadata': {
        getAPISubscriptionPolicyLink: async (apiId, policyId) => (OFFERED.has(`${apiId}:${policyId}`) ? {} : null),
    },
    'services/stripeService': {
        findOrCreateCustomerByEmail: async () => ({ id: 'cus-1' }),
        createCheckoutSession: async (request) => { checkoutRequests.push(request); return { id: 'cs-1', client_secret: 'secret' }; },
        retrieveCheckoutSession: async () => ({
            id: 'cs-1', payment_status: 'paid', customer: 'cus-1', subscription: 'stripe-sub-1',
            metadata: { dpSubId: 'sub-1', applicationID: 'app-1', apiReferenceID: 'ref-premium', policyId: 'cheap', policyName: 'Premium' },
        }),
    },
    'services/orgBillingKeyService': { getDecryptedStripeKeysForOrg: async () => ({ secretKey: 'sk', publishableKey: 'pk' }) },
    'services/moesifService': {},
    'utils/util': {
        invokeApiRequest: async (req, method, url, headers, body) => {
            cpRequests.push({ method, url, body });
            return { applicationId: 'cp-app-1', apiId: body?.apiId, subscriptionId: 'cp-sub-1' };
        },
    },
};
for (const [name, exports] of Object.entries(stubs)) {
    const file = require.resolve(path.join(SRC, name));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

// The service reads config.json from the working directory when it loads.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devportal-checkout-'));
fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({ controlPlane: { url: 'https://cp.example' } }));
const repoRoot = process.cwd();
process.chdir(configDir);
const monetizationService = require(path.join(SRC, 'services/monetizationService'));
process.chdir(repoRoot);

const user = { sub: 'alice', email: 'alice@example.com' };
const checkout = (body) => monetizationService.createCheckoutSession({ orgId: ORG, user, returnBaseUrl: 'https://portal', ...body });

test('checkout for a plan offered on the API uses the API reference and plan name from the database', async () => {
    await checkout({ applicationID: 'app-1', apiId: 'api-basic', policyId: 'cheap', apiReferenceID: 'ref-premium', policyName: 'Premium' });
    assert.equal(checkoutRequests.length, 1);
    assert.equal(checkoutRequests[0].priceId, 'price-cheap');
    assert.equal(checkoutRequests[0].metadata.apiReferenceID, 'ref-basic');
    assert.equal(checkoutRequests[0].metadata.policyName, 'Cheap');
});

test('checkout for a plan that is not offered on the API is rejected', async () => {
    await assert.rejects(checkout({ applicationID: 'app-1', apiId: 'api-premium', policyId: 'cheap' }), (err) => err.statusCode === 400);
    assert.equal(checkoutRequests.length, 0);
    assert.equal(createdRows.length, 0);
});

test('checkout requires an application owned by the caller', async () => {
    await assert.rejects(checkout({ apiId: 'api-basic', policyId: 'cheap' }), (err) => err.statusCode === 400);
    await assert.rejects(checkout({ applicationID: 'app-of-someone-else', apiId: 'api-basic', policyId: 'cheap' }), (err) => err.statusCode === 403);
    assert.equal(checkoutRequests.length, 0);
});

test('registration subscribes in the control plane to the API of the subscription row', async () => {
    await monetizationService.registerCheckoutSession({ orgId: ORG, checkoutSessionId: 'cs-1', user, req: {} });
    const subscribe = cpRequests.find((r) => r.method === 'POST');
    assert.ok(subscribe, 'expected a control plane subscription');
    assert.equal(subscribe.body.apiId, 'ref-basic');
    assert.equal(subscribe.body.throttlingPolicy, 'Cheap');
});

test('registration subscribes to the paid plan when the row plan changed during checkout', async () => {
    rowPolicyId = 'premium';
    await monetizationService.registerCheckoutSession({ orgId: ORG, checkoutSessionId: 'cs-1', user, req: {} });
    const subscribe = cpRequests.find((r) => r.method === 'POST');
    assert.ok(subscribe, 'expected a control plane subscription');
    assert.equal(subscribe.body.throttlingPolicy, 'Cheap');
    assert.equal(billingUpdates.at(-1).POLICY_ID, 'cheap');
});
