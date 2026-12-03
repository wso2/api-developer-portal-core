/*
 * CSRF token check for mutating routes.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The middleware reads config.json from the working directory when it loads.
const repoRoot = path.join(__dirname, '..');
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devportal-csrf-'));
fs.writeFileSync(path.join(configDir, 'config.json'),
    JSON.stringify({ advanced: { apiKey: { enabled: true, keyType: 'API-Key' } } }));
process.chdir(configDir);
const { getSessionCsrfToken, requireCsrfForMutatingApi } = require(path.join(repoRoot, 'src/middlewares/csrfProtection'));
process.chdir(repoRoot);

const buildReq = ({ session = false, headers = {} } = {}) => ({
    headers,
    body: {},
    session: {},
    socket: {},
    isAuthenticated: () => session,
});

const run = (req) => {
    let status = null;
    let nextCalled = false;
    const res = {
        status(code) {
            status = code;
            return { json: () => undefined };
        },
    };
    requireCsrfForMutatingApi(req, res, () => { nextCalled = true; });
    return { status, nextCalled };
};

test('session request with a valid token continues', () => {
    const req = buildReq({ session: true });
    req.headers['x-csrf-token'] = getSessionCsrfToken(req);
    assert.deepEqual(run(req), { status: null, nextCalled: true });
});

test('session request without a token is rejected', () => {
    assert.deepEqual(run(buildReq({ session: true })), { status: 403, nextCalled: false });
});

test('session request with an Authorization header still needs the token', () => {
    const req = buildReq({ session: true, headers: { authorization: 'Bearer abc.def.ghi' } });
    assert.deepEqual(run(req), { status: 403, nextCalled: false });
});

test('session request with an API key header still needs the token', () => {
    const req = buildReq({ session: true, headers: { 'api-key': 'value' } });
    assert.deepEqual(run(req), { status: 403, nextCalled: false });
});

test('request without a session using a bearer token is left to the route', () => {
    const req = buildReq({ headers: { authorization: 'Bearer abc.def.ghi' } });
    assert.deepEqual(run(req), { status: null, nextCalled: true });
});

test('request without a session using an API key is left to the route', () => {
    const req = buildReq({ headers: { 'api-key': 'value' } });
    assert.deepEqual(run(req), { status: null, nextCalled: true });
});

test('request without a session or credentials is rejected', () => {
    assert.deepEqual(run(buildReq()), { status: 403, nextCalled: false });
});

test('view settings write routes check the organization admin before the token', () => {
    const source = fs.readFileSync(path.join(repoRoot, 'src/routes/configureRoute.js'), 'utf8');
    const routes = [
        ["router.get('/:orgName/views/:viewName/llms-config'", false],
        ["router.put('/:orgName/views/:viewName/llms-config'", true],
        ["router.post('/:orgName/views/:viewName/llms.txt/preview'", true],
    ];
    for (const [start, writes] of routes) {
        const at = source.indexOf(start);
        assert.ok(at >= 0, start);
        const line = source.slice(at, source.indexOf(');', at));
        const admin = line.indexOf('requireAdminApi');
        assert.ok(admin > 0, start);
        if (writes) {
            const csrf = line.indexOf('requireCsrfForMutatingApi');
            assert.ok(csrf > admin, start);
        }
    }
});
