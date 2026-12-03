/*
 * Which published workflows the gallery, detail page and agent endpoints return.
 * The controller is loaded with stubbed DAOs and render helpers.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');

const ORG = { ORG_ID: 'org-a-id', ORG_NAME: 'orga', ORGANIZATION_IDENTIFIER: 'choreo-org-a', ORG_CONFIG: {} };
const FLOWS = [
    { API_FLOW_ID: '1', HANDLE: 'public-flow', NAME: 'Public flow', VISIBILITY: 'PUBLIC', AGENT_VISIBILITY: 'VISIBLE', STATUS: 'PUBLISHED', CONTENT_TYPE: 'ARAZZO', FILE_CONTENT: '{}' },
    { API_FLOW_ID: '2', HANDLE: 'private-flow', NAME: 'Private flow', VISIBILITY: 'PRIVATE', AGENT_VISIBILITY: 'VISIBLE', STATUS: 'PUBLISHED', CONTENT_TYPE: 'ARAZZO', FILE_CONTENT: '{}' },
];

const matches = (flow, { visibility, agentVisibility } = {}) =>
    (!visibility || flow.VISIBILITY === visibility) && (!agentVisibility || flow.AGENT_VISIBILITY === agentVisibility);

const stubs = {
    'dao/admin': { getOrganization: async () => ORG, getOrgContent: async () => null },
    'dao/apiMetadata': { getViewID: async () => 'view-1' },
    'dao/apiFlow': {
        getPublishedAPIFlows: async (orgID, viewId, filter) => FLOWS.filter((flow) => matches(flow, filter)),
        getPublishedAPIFlowByHandle: async (orgID, viewId, handle, filter) =>
            FLOWS.find((flow) => flow.HANDLE === handle && matches(flow, filter)) || null,
    },
    'services/apiFlowService': {},
    'config/logger': { error() {}, warn() {}, info() {}, debug() {} },
    'utils/util': {
        renderTemplate: (templatePath, layoutPath, content) => `error:${content.errorMessage}`,
        loadLayoutFromAPI: async () => '',
        renderGivenTemplate: async () => '',
        renderTemplateFromAPI: async (content) => JSON.stringify(content.apiFlows ? content.apiFlows.map((f) => f.handle) : content.flow.name),
        isAiDisabledForPortal: async () => false,
    },
};
for (const [name, exports] of Object.entries(stubs)) {
    const file = require.resolve(path.join(SRC, name));
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

// The controller reads config.json from the working directory when it loads.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devportal-flows-'));
fs.writeFileSync(path.join(configDir, 'config.json'), '{}');
const repoRoot = process.cwd();
process.chdir(configDir);
const controller = require(path.join(SRC, 'controllers/apiFlowsController'));
process.chdir(repoRoot);

const ANONYMOUS = undefined;
const MEMBER = { userOrg: 'choreo-org-a', authorizedOrgs: ['choreo-org-a'] };
const OTHER_ORG = { userOrg: 'choreo-org-b', authorizedOrgs: ['choreo-org-b'] };

async function call(handler, user, handle) {
    const res = {
        statusCode: 200,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        send(body) { this.body = body; return this; },
        json(body) { this.body = body; return this; },
        setHeader() {},
    };
    await handler({ params: { orgName: 'orga', viewName: 'default', handle }, user }, res);
    return res;
}

const handlers = {
    'detail page': controller.loadAPIFlowDetail,
    'markdown': controller.getWorkflowDetailMd,
    'arazzo.json': controller.getWorkflowArazzoSpec,
    'prompt': controller.getFlowPromptJSON,
};

for (const [label, handler] of Object.entries(handlers)) {
    test(`${label}: private workflow is not found for anonymous visitors`, async () => {
        assert.equal((await call(handler, ANONYMOUS, 'private-flow')).statusCode, 404);
    });

    test(`${label}: private workflow is not found for members of another organization`, async () => {
        assert.equal((await call(handler, OTHER_ORG, 'private-flow')).statusCode, 404);
    });

    test(`${label}: private workflow is returned to members`, async () => {
        assert.equal((await call(handler, MEMBER, 'private-flow')).statusCode, 200);
    });

    test(`${label}: public workflow is returned to anonymous visitors`, async () => {
        assert.equal((await call(handler, ANONYMOUS, 'public-flow')).statusCode, 200);
    });
}

test('gallery lists public workflows for anonymous visitors and other organizations', async () => {
    for (const user of [ANONYMOUS, OTHER_ORG]) {
        const res = await call(controller.loadAPIFlows, user);
        assert.deepEqual(JSON.parse(res.body), ['public-flow']);
    }
});

test('gallery lists public and private workflows for members', async () => {
    const res = await call(controller.loadAPIFlows, MEMBER);
    assert.deepEqual(JSON.parse(res.body), ['public-flow', 'private-flow']);
});

test('workflow list markdown contains public workflows only, also for members', async () => {
    for (const user of [ANONYMOUS, MEMBER]) {
        const res = await call(controller.getAllPublishedFlowsMD, user);
        assert.match(res.body, /public-flow/);
        assert.doesNotMatch(res.body, /private-flow/);
    }
});

test('llms.txt content uses published public workflows only', () => {
    const source = fs.readFileSync(path.join(SRC, 'controllers/apiContentController.js'), 'utf8');
    assert.match(source, /allApiFlows\.filter\(flow => flow\.status === 'PUBLISHED' && flow\.visibility === 'PUBLIC'\)/);
});
