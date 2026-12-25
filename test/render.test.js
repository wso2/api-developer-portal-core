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
 * Renders every themable page across the states production actually produces, and
 * asserts the selectors the browser scripts depend on are still in the output.
 *
 * These are the selectors whose loss is silent: nothing errors, the page just
 * stops working. No database - the render harness stubs the stored-file layer.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { renderThemablePage, renderInternalPage } = require('./helpers/render');
const ctx = require('./fixtures/contexts');

const MODES = ['DEFAULT', 'APISONLY', 'MCPSERVERSONLY'];

// src/scripts/common.js dereferences these unguarded at the top of its
// DOMContentLoaded handler. A layout missing any one throws and kills every later
// handler in the file, including window.showSubscribeButtonLoading.
const MANDATORY_LAYOUT_IDS = ['id="sidebar"', 'id="collapseBtn"', 'id="api-submenu"'];

function renderAll(pagePath, context, opts) {
    const { html } = renderThemablePage(pagePath, context, opts);
    return html;
}

test('every themable page renders in every devportal mode', () => {
    const pages = [
        ['pages/home', ctx.home],
        ['pages/apis', ctx.apis],
        ['pages/api-landing', ctx.apiLanding],
        ['pages/docs', ctx.docs],
    ];
    for (const mode of MODES) {
        for (const [page, build] of pages) {
            for (const isAuthenticated of [false, true]) {
                const context = build({
                    devportalMode: mode,
                    isAuthenticated,
                    profile: isAuthenticated ? ctx.profile : null,
                });
                assert.doesNotThrow(
                    () => renderAll(page, context),
                    `${page} threw for mode=${mode} authenticated=${isAuthenticated}`
                );
            }
        }
    }
});

test('both feature-flag states render - the flag gates three unrelated things', () => {
    // showApiWorkflowsNav gates the API Workflows nav item, the admin Settings nav
    // item, and the "Discover with AI" hero button. A single-state suite misses two.
    for (const showApiWorkflowsNav of [false, true]) {
        for (const showPlatformApiKeysNav of [false, true]) {
            const context = ctx.home({ showApiWorkflowsNav, showPlatformApiKeysNav, profile: { ...ctx.profile, isAdmin: true } });
            assert.doesNotThrow(() => renderAll('pages/home', context));
        }
    }
    const withFlag = renderAll('pages/home', ctx.home({ showApiWorkflowsNav: true }));
    const withoutFlag = renderAll('pages/home', ctx.home({ showApiWorkflowsNav: false }));
    assert.ok(withFlag.includes('discover-ai-btn'), 'the Discover with AI button should appear when the flag is on');
    assert.ok(!withoutFlag.includes('discover-ai-btn'), 'and should be absent when it is off');
});

test('an API with no image data still renders the listing', () => {
    // apiDTO nests tags and labels inside the DP_API_IMAGEDATA conditional, so this
    // shape reaches templates with neither field defined.
    const context = ctx.apis({ apiMetadata: [ctx.apiWithoutImage], tags: [] });
    assert.doesNotThrow(() => renderAll('pages/apis', context));
});

test('an authenticated listing renders an API on a non-platform gateway', () => {
    // Was a live HTTP 500, fixed on two fronts and kept as a regression guard.
    //
    // This is the {{else}} branch taken when a user is authenticated, the API is not
    // token-based-subscription, and its gatewayType is not "wso2/api-platform". It
    // calls {{#if (some ... "subscribed")}} over the applications list.
    //
    // The path is correct as written: apiContentController sets metaData.applications
    // per API item (the list carrying the `subscribed` flag), which is what this reads.
    // The fault was in `some` itself. It is only ever called as a subexpression, and it
    // answered a non-array with `options.inverse(this)` - but a subexpression's options
    // object has no inverse, so any API reaching the template without that field threw
    // TypeError and took the whole listing down with it.
    const context = ctx.apis({
        apiMetadata: [ctx.apiOnForeignGateway],
        isAuthenticated: true,
        profile: ctx.profile,
    });
    assert.doesNotThrow(() => renderAll('pages/apis', context));
});

test('an empty API listing renders', () => {
    assert.doesNotThrow(() => renderAll('pages/apis', ctx.apis({ apiMetadata: [], tags: [] })));
});

test('every rendered page carries the ids common.js dereferences unguarded', () => {
    for (const [page, build] of [['pages/home', ctx.home], ['pages/apis', ctx.apis], ['pages/docs', ctx.docs]]) {
        const html = renderAll(page, build());
        for (const id of MANDATORY_LAYOUT_IDS) {
            assert.ok(html.includes(id), `${page} is missing ${id} - this silently breaks every later handler in common.js`);
        }
    }
});

test('the API listing keeps the selectors the subscribe flow drives', () => {
    // The button class this used to name is not one of them: with a listing context the
    // subscription modal's plan loop renders nothing at all, so neither the old
    // common-btn-primary nor a dp-btn replacement appears - swapping one for the other
    // just moved the assertion onto the create-app dialog's Save button, which the
    // subscribe flow never touches. What the flow does dereference is below.
    const html = renderAll('pages/apis', ctx.apis());
    for (const selector of ['message-overlay', 'id="query"', 'apiCard-']) {
        assert.ok(html.includes(selector), `the API listing lost ${selector}`);
    }
});

test('a stored theme overrides only the seven customizable partials', () => {
    const stored = {
        header: '<header id="stored-header">stored</header>',
        home: '<div id="stored-home">stored</div>',
        // Not customizable: the disk version must win regardless.
        sidebar: '<nav id="stored-sidebar">stored</nav>',
        footer: '<footer id="stored-footer">stored</footer>',
    };
    const { html, honoured, ignored } = renderThemablePage('pages/home', ctx.home(), { storedPartials: stored });

    assert.deepStrictEqual(honoured.sort(), ['header', 'home']);
    assert.deepStrictEqual(ignored.sort(), ['footer', 'sidebar']);
    assert.ok(html.includes('id="stored-header"'), 'the stored header should win - header is customizable');
    assert.ok(html.includes('id="stored-home"'), 'the stored home should win - home is customizable');
    assert.ok(!html.includes('id="stored-sidebar"'), 'the stored sidebar must be ignored - sidebar is not customizable');
    assert.ok(html.includes('id="sidebar"'), 'and our disk sidebar must render instead');
});

test('the plan cards in the rail are stacked, not left on their three-up grid', () => {
    // The partial's cards carry col-lg-4 col-md-6 col-12 because it was written as a
    // full-width section. Inside the 22.5rem rail those columns still ask for a third
    // of their container, which is about 7rem a card, so components.css overrides them -
    // but only while the rail is a rail.
    //
    // The override is scoped to a min-width block rather than applied everywhere and
    // undone below. Undoing it was the bug: `width: auto` does not hand sizing back to
    // Bootstrap, it defeats it, so every plan card shrink-wrapped to 299px from 360px up
    // to 1024px - wider than its container on a phone, and stranded in 819px of space at
    // the top of the range. The two breakpoints still have to meet exactly: the override
    // starts one pixel above the width at which the rail collapses.
    const html = renderAll('pages/api-landing', ctx.apiLandingWithPlans());
    assert.ok(html.includes('aov-body-sidebar'), 'expected the rail to render');
    assert.ok(/class="col-lg-4[^"]*"/.test(html), 'the partial still uses the three-up grid');

    const components = fs.readFileSync(
        path.join(__dirname, '..', 'src', 'styles', 'components.css'), 'utf8'
    );
    assert.match(
        components, /\.aov-body-sidebar \.row > \[class\*="col-"\]/,
        'components.css must override the grid inside the rail'
    );

    // Compare the two breakpoints that have to meet, not every media query in the file.
    const widthOfBlockContaining = (kind, needle) => {
        const re = new RegExp(`@media \\(${kind}-width: (\\d+)px\\)\\s*\\{([\\s\\S]*?)\\n\\}`, 'g');
        for (const m of components.matchAll(re)) {
            if (m[2].includes(needle)) return Number(m[1]);
        }
        return null;
    };
    const railAt = widthOfBlockContaining('max', '.aov-body-sidebar { width: 100%');
    const gridAt = widthOfBlockContaining('min', '.aov-body-sidebar .row > [class*="col-"]');

    assert.ok(railAt && gridAt, `expected both breakpoints, got rail=${railAt} grid=${gridAt}`);
    assert.strictEqual(
        gridAt, railAt + 1,
        `the rail collapses at or below ${railAt}px but the grid override starts at ${gridAt}px - `
        + `these must be adjacent, or there is a band where one applies without the other`
    );
});

test('every SVG-recolour container still holds an image', () => {
    // common.js guards the container but not its child:
    //     if (apisImage) { fetch(document.querySelector("#apisImage img").src) ... }
    // so a container kept without an <img> inside throws and kills every later handler
    // in that file. Either keep the container with an image, or remove it entirely.
    const html = renderAll('pages/home', ctx.home());
    for (const id of ['apisImage', 'applicationsImage', 'launchImage', 'heroImage']) {
        if (!html.includes(`id="${id}"`)) continue;   // removing it altogether is fine
        const after = html.slice(html.indexOf(`id="${id}"`));
        const block = after.slice(0, after.indexOf('</div>'));
        assert.ok(
            block.includes('<img'),
            `#${id} is present but holds no <img> - common.js dereferences that child unguarded`
        );
    }
});

test('the landing rail appears only when it has something to show', () => {
    // The two-column body puts subscription plans in a fixed-width rail. Gating that
    // rail on subscriptionPlans alone would be wrong: api-subscription-plans also
    // carries the existing-platform-subscriptions table and the
    // window.__subscriptionOrgID bootstrap that platform-subscription.js reads. So the
    // condition covers both, and an API with subscriptions but no offered plans still
    // renders its rail.
    const rail = (over) => renderAll('pages/api-landing', ctx.apiLanding(over)).includes('aov-body-sidebar');

    assert.ok(rail({}), 'an API with plans should show the rail');
    assert.ok(
        rail({ subscriptionPlans: [], platformSubscriptions: [{ subscriptionId: 's1' }] }),
        'an API with an existing subscription but no offered plans must still show the rail'
    );
    assert.ok(
        !rail({ subscriptionPlans: [], platformSubscriptions: [] }),
        'with neither, the rail should collapse rather than leave an empty column'
    );

    // And the cards themselves must survive the restructure. This shape - a third-party
    // gateway with plans on offer - is the only one that reaches them.
    const withCards = renderAll('pages/api-landing', ctx.apiLandingWithPlans());
    assert.ok(withCards.includes('id="subscriptionCard-pol-1"'), 'plan cards lost their JS-bound id');
    assert.ok(withCards.includes('aov-body-sidebar'), 'plan cards should render inside the rail');

    for (const page of ['pages/api-landing', 'pages/mcp-landing']) {
        assert.ok(
            renderAll(page, ctx.apiLanding()).includes('aov-body'),
            `${page} should use the two-column body`
        );
    }
});

test('internal pages render under both the disk layout and a stored one', () => {
    const context = { ...ctx.home(), applicationsMetadata: [] };
    assert.doesNotThrow(() => renderInternalPage('applications', context), 'applications failed under the disk layout');

    // An organization with a stored theme renders internal pages inside its own
    // frozen copy of the layout, which is why anything added to the disk layout
    // never reaches them.
    const frozenLayout = '<!DOCTYPE html><html><head><title>DevPortal</title></head><body>{{{ body }}}</body></html>';
    assert.doesNotThrow(
        () => renderInternalPage('applications', context, { storedLayout: frozenLayout }),
        'applications failed under a stored layout'
    );
});

test('the application pages render one table idiom and no legacy button classes', () => {
    // Both pages were the last holders of .app-table (a tinted header band) and of
    // .common-btn-* (square, fill-on-hover). Everything else in the portal renders
    // .sub-table and .dp-btn, so a user moving between /subscriptions, /api-keys and
    // these two saw the same table drawn two different ways.
    //
    // One exception, by request: the Subscribe buttons in the plan cards and the plan
    // dialog keep common-btn-primary. That dialog is included by both pages, so the
    // sweep below skips any line carrying a subscribe-btn class.
    for (const [page, context] of [['application', ctx.application()], ['manage-keys', ctx.manageKeys()]]) {
        const html = renderInternalPage(page, context);
        assert.ok(html.includes('class="sub-table"'), `${page} should render the shared table`);
        assert.ok(!/class="app-table|class="app-th|class="app-td/.test(html), `${page} still renders app-table`);
        const legacyButtons = html.split('\n')
            .filter((line) => line.includes('common-btn') && !line.includes('subscribe-btn'));
        assert.deepStrictEqual(
            legacyButtons, [],
            `${page} still renders a common-btn button:\n  ${legacyButtons[0]?.trim()}`
        );
        assert.ok(!html.includes('class="btn-close"'), `${page} still renders a Bootstrap btn-close`);
    }
});

test('the application page sends plan changes to the API, not to a second dialog', () => {
    // The edit icon used to open its own plan dialog here, a parallel implementation of
    // the choice the API's own subscription section already makes - with the
    // one-app-one-plan rules and the switch-plan flow the dialog never had.
    const html = renderInternalPage('application', ctx.application());
    assert.ok(!html.includes("loadModal('planModal-"), 'the plan dialog should no longer be wired up here');
    assert.ok(html.includes('/api/orders-api#subscriptionPlans'), 'the proxy row should link to the API section');
    assert.ok(html.includes('/mcp/orders-mcp#subscriptionPlans'), 'the MCP row should link to the MCP section');
});

test('an application section with nothing in it renders an empty state, not an empty table', () => {
    // Both tables were gated on subAPIs - the same list for both - while their rows were
    // filtered by apiType. An application subscribed only to REST APIs therefore drew a
    // headers-only MCP table, and one subscribed only to MCP servers drew an empty proxy
    // table. Each is gated on its own count now.
    const empty = renderInternalPage('application', ctx.applicationEmpty());
    assert.ok(!empty.includes('class="sub-table"'), 'no table should render with nothing subscribed');
    for (const title of ['No API subscriptions', 'No MCP server subscriptions', 'No token-based subscriptions']) {
        assert.ok(empty.includes(title), `expected the ${title} empty state`);
    }

    // REST-only: the proxy table renders, the MCP section shows its empty state.
    const restOnly = renderInternalPage('application', ctx.application({
        subAPIs: [ctx.application().subAPIs[0]], otherAPICount: 1, mcpAPICount: 0,
    }));
    assert.ok(restOnly.includes('id="app-table-app-1"'), 'the proxy table should still render');
    assert.ok(!restOnly.includes('id="app-table-mcp-app-1"'), 'the MCP table should not render at all');
    assert.ok(restOnly.includes('No MCP server subscriptions'), 'the MCP section should show its empty state');
});

test('the revoke buttons across the portal share one danger style', () => {
    // .ak-btn-danger, .aov-sub-danger and .api-key-actions .api-key-revoke were three
    // aliases of the same declaration on three pages. .dp-btn--danger is the one copy.
    const manageKeys = renderInternalPage('manage-keys', ctx.manageKeys());
    assert.ok(manageKeys.includes('dp-btn dp-btn--danger api-key-revoke'), 'revoke should carry the shared danger style');
    const landing = renderAll('pages/api-landing', ctx.apiLandingWithPlans());
    assert.ok(!landing.includes('aov-sub-danger'), 'the landing page should no longer use the alias');
});

test('a deactivated token-based subscription keeps its plan card subscribed', () => {
    // Deactivating does not remove the subscription - it can be reactivated from the card
    // above, and the self-hosted gateway allows only one subscription per API. So the plan
    // card keeps pointing at it rather than offering Subscribe, which would open a
    // switch-plan confirmation for the plan the user already holds. The isCurrentPlan
    // helper matches on plan name with no status filter, and the two client-side refreshes
    // (refreshLandingPageSubscriptions, prepareSubscriptionModal) now agree with it.
    const html = renderAll('pages/api-landing', ctx.apiLandingPlatformInactiveSub());
    const goldCard = html.slice(html.indexOf('id="subscriptionCard-pol-1"'));
    const silverCard = goldCard.slice(goldCard.indexOf('id="subscriptionCard-pol-2"'));

    assert.ok(
        goldCard.slice(0, goldCard.indexOf('id="subscriptionCard-pol-2"')).includes('aov-plan-card--subscribed'),
        'the deactivated plan should still render as subscribed'
    );
    assert.ok(!silverCard.includes('aov-plan-card--subscribed'), 'the other plan should not');
    assert.ok(html.includes('View subscription'), 'expected the View subscription control to render');
});

test('no template has a collapsed line', () => {
    /* A guard for one specific accident. A class-rename pass over these partials used a
       regex for a whole markup block - `<div class="info-box">…</div>` with a non-greedy
       body - and in the key dialogs those boxes hold a title, a <p> AND a floated icon
       sibling, so the body ran past the box and swallowed the rest of the dialog, leaving
       the token field and the footer buttons inside a <span> on one 1,700-character line.
       It still compiled and its <div>s still balanced, so nothing else caught it; the
       line length is what gives it away. The longest legitimate line in these templates
       is about 370 characters. */
    const LIMIT = 600;
    const { walk, rel, read, REPO_ROOT, themeTemplates } = require('./helpers/themeFiles');
    const templates = [...themeTemplates(), ...walk(path.join(REPO_ROOT, 'src', 'pages'), '.hbs')];
    // Vector data does not count: an inline SVG path is legitimately over a thousand
    // characters, and create-api-flow.hbs carries one at exactly that length.
    const measure = (line) => line.replace(/\sd="[^"]*"/g, ' d=""').length;
    const offenders = [];
    for (const file of templates) {
        read(file).split('\n').forEach((line, i) => {
            if (measure(line) > LIMIT) offenders.push(`${rel(file)}:${i + 1} (${measure(line)} chars)`);
        });
    }
    assert.deepStrictEqual(
        offenders, [],
        'these lines are long enough to be a collapsed block rather than markup:\n  '
        + offenders.join('\n  ')
    );
});

test('a plan card separates its subscribed banner from the selected application', () => {
    /* Cloud gateway: several applications may hold the same plan, so the card carries two
       independent states.

         banner  - aov-plan-card--subscribed, from subscribedPlanIds: ANY application
         control - Subscribe vs View subscription, from the SELECTED application

       Both controls are rendered and common.js's syncSubscribeControl picks one by
       flipping .subscription-container--selected-subscribed, so the card must ship both
       and mark each application row with whether it holds THIS plan. */
    const html = renderAll('pages/api-landing', ctx.apiLandingMultiApp());
    const cardOf = (policyId) => {
        const start = html.indexOf(`id="subscriptionCard-${policyId}"`);
        assert.ok(start > -1, `no card for ${policyId}`);
        const next = html.indexOf('id="subscriptionCard-', start + 1);
        return html.slice(start, next === -1 ? undefined : next);
    };
    const itemOf = (card, appId) => {
        const m = card.match(new RegExp(`<div[^>]*data-value="${appId}"[^>]*>`));
        assert.ok(m, `no application row for ${appId}`);
        return m[0];
    };

    const unlimited = cardOf('pol-1');           // App A holds it; App B is on Silver
    assert.match(unlimited, /aov-plan-card--subscribed/, 'App A holds this plan, so the banner shows');
    assert.match(unlimited, /class="[^"]*subscribe-btn/, 'the Subscribe control must render');
    assert.match(unlimited, /plan-view-sub-btn/, 'the View subscription control must render too');

    assert.match(itemOf(unlimited, 'app-a'), /data-subscribed="true"/, 'App A holds this plan');
    assert.doesNotMatch(itemOf(unlimited, 'app-a'), /select-item[^"]*disabled/, 'and stays selectable - it is the way back');
    assert.match(itemOf(unlimited, 'app-b'), /data-subscribed="false"/, 'App B is on another plan of this API');
    assert.match(itemOf(unlimited, 'app-b'), /select-item disabled/, 'so it is not offered here');
    for (const free of ['app-c', 'app-d']) {
        assert.match(itemOf(unlimited, free), /data-subscribed="false"/, `${free} holds nothing`);
        assert.doesNotMatch(itemOf(unlimited, free), /select-item disabled/, `${free} must stay selectable`);
    }

    // The banner is per plan, not per API: Silver has its own holder, App B.
    assert.match(cardOf('pol-2'), /aov-plan-card--subscribed/);
    assert.match(itemOf(cardOf('pol-2'), 'app-b'), /data-subscribed="true"/);
    assert.match(itemOf(cardOf('pol-2'), 'app-a'), /select-item disabled/);
});

test('the self-hosted plan card stays card-level, with no application dropdown', () => {
    // A token-based (wso2/api-platform) subscription is not bound to an application, so
    // this branch must keep deciding its control from the plan alone - no data-subscribed,
    // no application rows - and must not pick up the app-based machinery by accident.
    const html = renderAll('pages/api-landing', ctx.apiLandingPlatformInactiveSub());
    assert.match(html, /aov-plan-when-subscribed/, 'the token branch swaps on the card state');
    assert.doesNotMatch(html, /data-subscribed=/, 'no per-application state on a self-hosted plan');
    assert.doesNotMatch(html, /plan-view-sub-btn/, 'and not the app-based control pair');
});

test('the DTO fills subscriptionPolicies from either DAO path', () => {
    // The listing and the search reach APIDTO by different routes and name the same
    // aggregate differently: getAllAPIMetadata returns Sequelize instances whose include
    // is aliased DP_SUBSCRIPTION_POLICies, searchAPIMetadata is raw SQL aggregating
    // JSON_AGG(...) AS "DP_API_SUBSCRIPTION_POLICY".
    //
    // Reading only the first left every search result without subscriptionPolicies, and
    // apiContentController's signed-in enrichment loop then called .find on undefined -
    // an HTTP 500 on the whole listing for any user subscribed to a match. Logged-out
    // search was unaffected, which is what made it look intermittent.
    const APIDTO = require('../src/dto/apiDTO');
    const policy = { POLICY_ID: 'p1', POLICY_NAME: 'Gold', DISPLAY_NAME: 'Gold', DESCRIPTION: '', REQUEST_COUNT: 10 };
    const base = { API_ID: 'a1', API_HANDLE: 'a-1', API_NAME: 'A', API_TYPE: 'REST' };

    const viaListing = new APIDTO({ ...base, DP_SUBSCRIPTION_POLICies: [policy] });
    const viaSearch = new APIDTO({ ...base, DP_API_SUBSCRIPTION_POLICY: [policy] });

    for (const [label, dto] of [['listing', viaListing], ['search', viaSearch]]) {
        assert.ok(Array.isArray(dto.subscriptionPolicies), `${label} path left subscriptionPolicies unset`);
        assert.strictEqual(dto.subscriptionPolicies.length, 1, `${label} path lost the policy`);
        assert.strictEqual(dto.subscriptionPolicies[0].policyID, 'p1', `${label} path mapped the policy wrong`);
    }

    // And an API genuinely carrying no policies must not gain a bogus empty array from
    // the aggregate's '[]' default being mistaken for absence.
    assert.doesNotThrow(() => new APIDTO(base));
});

test('manage keys buttons read key details from data attributes', () => {
    // Scope names come from the API definition and may contain quotes or angle brackets.
    // The token and API key buttons keep them in data attributes and read them from
    // there, so a scope name like this one still opens the right dialog.
    const scope = '<b>zz-scope</b> it\'s';
    const subAPI = ctx.manageKeys().subAPIsForApplicationKeys[0];
    const html = renderInternalPage('manage-keys', ctx.manageKeys({
        subscriptionScopes: [scope],
        subAPIsForApplicationKeys: [{ ...subAPI, scopes: [scope] }],
    }));

    const handlers = [...html.matchAll(/\bon[cC]lick="([^"]*)"/g)].map(m => m[1]);
    assert.ok(handlers.length > 0, 'the page should still render its buttons');
    for (const handler of handlers) {
        assert.ok(!handler.includes('zz-scope'), `a handler should read scopes from data attributes: ${handler}`);
        assert.ok(!handler.includes('cs-prod'), `a handler should read the consumer secret from the page: ${handler}`);
    }

    const expected = '[&quot;\\u003cb\\u003ezz-scope\\u003c/b\\u003e it\\u0027s&quot;]';
    assert.ok(html.includes(`data-subscribed-scopes="${expected}"`), 'the scopes should be kept in a data attribute');
    assert.ok(html.includes('onclick="generateOauthKeyFromButton(this)"'), 'the token buttons should read their own data');
    assert.ok(html.includes('this.dataset.subscribedScopes'), 'the API key buttons should read scopes from data');
});

test('the key scripts show scope names exactly as defined', () => {
    // The scope tags show each name as written, angle brackets included, so the tags
    // are built from text rather than an HTML string.
    for (const file of ['oauth2-key-generation.js', 'api-key-generation.js']) {
        const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'scripts', file), 'utf8');
        assert.ok(!/innerHTML\s*=\s*`[^`]*\$\{\s*scope\b/.test(source), `${file} should build scope tags from text`);
    }
});
