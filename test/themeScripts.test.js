/*
 * Proves the theme we ship survives our own upload endpoint.
 *
 * validateScripts() is what POST/PUT .../layout runs over every uploaded .hbs.
 * If a template we ship carries a <script> that is not on the allowlist, any
 * customer who downloads the default theme, tweaks it and re-uploads gets a 400.
 */
const test = require('node:test');
const assert = require('node:assert');

/* scriptValidation rather than util: util.js requires dao/admin, which reaches
   db/sequelize and `require(process.cwd() + '/config.json')` at import time. That file is
   gitignored, so requiring util here failed on a fresh checkout - which is what broke this
   suite on CI while it passed on any machine with a local config.json. The function is the
   same one util re-exports, so this still covers what the upload endpoint runs. */
const util = require('../src/utils/scriptValidation');
const { themeTemplates, acmeTemplates, rel, read } = require('./helpers/themeFiles');

function assertAccepted(files, label) {
    const rejected = [];
    for (const file of files) {
        try {
            util.validateScripts(read(file));
        } catch (err) {
            rejected.push(`${rel(file)}: ${err.description || err.message}`);
        }
    }
    assert.deepStrictEqual(rejected, [], `${label} rejected by validateScripts:\n  ${rejected.join('\n  ')}`);
}

test('validateScripts is exported and callable', () => {
    assert.strictEqual(typeof util.validateScripts, 'function');
});

test('every shipped theme template passes validateScripts', () => {
    const files = themeTemplates();
    assert.ok(files.length > 0, 'expected to find theme templates');
    assertAccepted(files, 'shipped theme templates');
});

test('the committed ACME theme still passes validateScripts', () => {
    const files = acmeTemplates();
    assert.ok(files.length > 0, 'expected to find the ACME fixture');
    assertAccepted(files, 'ACME fixture templates');
});

test('validateScripts still rejects a script that is not allowlisted', () => {
    assert.throws(
        () => util.validateScripts("<script src='https://evil.example.com/x.js'></script>"),
        (err) => err.statusCode === 400 && /not allowed/i.test(err.description),
        'validateScripts must reject unknown script sources - otherwise this suite proves nothing'
    );
});

const assertRejected = (label, content) => assert.throws(
    () => util.validateScripts(content),
    (err) => err.statusCode === 400,
    `expected a 400 for ${label}`
);

const assertPasses = (label, content) => assert.doesNotThrow(() => util.validateScripts(content), label);

test('event handler attributes must be on the list', () => {
    assertRejected('unlisted handler', '<img src=x onerror=alert(1)>');
    assertRejected('upper case handler', '<IMG SRC=x ONERROR=alert(1)>');
    assertRejected('svg handler', '<svg onload=alert(1)>');
    assertPasses('listed handler', `<span onclick="closeModal('planModal-{{apiID}}')"></span>`);
});

test('event handlers are checked as rendered, without template comments and expressions', () => {
    assertRejected('handler after an empty comment', '<img src=x {{!----}}onerror=alert(1)>');
    assertRejected('handler after a comment', '<img src=x {{!-- x --}}onerror="alert(1)">');
    assertRejected('handler name split by an expression', '<img src=x on{{x}}error=alert(1)>');
    assertRejected('listed handler with a different expression', `<span onclick="closeModal('planModal-{{{apiID}}}')"></span>`);
});

test('script URLs are rejected in URL attributes', () => {
    assertRejected('javascript href', '<a href="javascript:alert(1)">x</a>');
    assertRejected('character reference in scheme', '<a href="jav&#x61;script:alert(1)">x</a>');
    assertRejected('tab in scheme', '<a href="java\tscript:alert(1)">x</a>');
    assertPasses('out-of-range character references', '<a href="&#x110000;&#99999999999;&#xD800;&#0;.html">x</a>');
    assertRejected('formaction', '<button formaction="javascript:alert(1)">x</button>');
    assertRejected('html data URL', '<embed src="data:text/html;base64,AAAA">');
    assertPasses('image data URL', '<img src="data:image/png;base64,AAAA">');
    assertPasses('template URL', '<a href="{{baseUrl}}/apis">APIs</a>');
    assertPasses('relative link starting with a scheme name', '<a href="javascript-guide.html">Guide</a><a href="vbscript-notes.html">Notes</a>');
    assertRejected('colon from an expression', '<a href="javascript{{x}}alert(1)">x</a>');
    assertRejected('colon after a template comment', '<a href="javascript{{!----}}:alert(1)">x</a>');
});

test('srcdoc, base and meta refresh are rejected', () => {
    assertRejected('srcdoc', '<iframe srcdoc="x"></iframe>');
    assertRejected('base', '<base href="https://example.com/">');
    assertRejected('meta refresh', '<meta http-equiv="refresh" content="0;url=https://example.com">');
});

test('script tags are matched in every form', () => {
    assertRejected('slash before attributes', '<script/src="https://evil.example.com/x.js"></script>');
    assertRejected('unclosed', '<script src="https://evil.example.com/x.js">');
    assertRejected('tag name built from expressions', '<scr{{x}}ipt>alert(1)</scr{{x}}ipt>');
    assertRejected('tag name split by a comment', '<scr{{!}}ipt>alert(1)</scr{{!}}ipt>');
    assertRejected('tag name from block alternatives', '<scr{{#if a}}ipt{{else}}x{{/if}} src="https://evil.example.com/x.js"></script>');
    assertRejected('tag name from a block', '<{{#if a}}base{{/if}} href="https://example.com/">');
});

test('regular template markup is accepted', () => {
    assertPasses('expressions and comments', '<a href="{{baseUrl}}/apis" class="{{#if active}}active{{/if}}">{{profile.firstName}}</a> {{!-- note --}}');
    assertPasses('block helper inside a tag', '<option value="a" {{#if sel}}selected{{/if}}>A</option>');
    assertPasses('block helper around whole attributes', '<div {{#if a}}class="x" id="y"{{/if}}></div>');
    assertPasses('block helper alternatives', '<input {{#if a}}checked{{else if b}}disabled{{else}}readonly{{/if}}>');
});

test('attribute names built from template expressions are rejected', () => {
    assertRejected('name split by block alternatives', '<iframe sr{{#if a}}cdoc{{else}}x{{/if}}="x"></iframe>');
    assertRejected('name joined across blocks', '<a {{#if a}}hr{{/if}}{{#if b}}ef{{/if}}="javascript:alert(1)">x</a>');
    assertRejected('name joined with an expression', '<img src=x o{{handler}}=alert(1)>');
    assertRejected('nested blocks', '<a {{#if a}}{{#if b}}hr{{/if}}ef{{/if}}="javascript:alert(1)">x</a>');
    assertPasses('text mentioning a handler', '<p>Use the onclick = handler docs</p>');
});

test('the console theme passes validateScripts', { skip: !process.env.CONSOLE_THEME_DIR && 'set CONSOLE_THEME_DIR to a console default-org-theme directory' }, () => {
    const fs = require('fs');
    const path = require('path');
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        return entry.name.endsWith('.hbs') ? [full] : [];
    });
    assertAccepted(walk(process.env.CONSOLE_THEME_DIR), 'console theme templates');
});

test('rendered markup: a handler with two possible values passes with either', () => {
    const button = (status) => `<button onclick="togglePlatformSubscriptionStatus('o1', 's1', '${status}')">x</button>`;
    for (const status of ['ACTIVE', 'INACTIVE']) {
        assert.doesNotThrow(() => util.validateRenderedMarkup(button(status)), status);
    }
    for (const status of ['', 'INACTIVEACTIVE', 'OTHER']) {
        assert.throws(() => util.validateRenderedMarkup(button(status)), undefined, status);
    }
});

test('rendered markup: a JSON data block passes with any data, other scripts do not', () => {
    const block = (data) => `<script id="existing-subs-data" type="application/json">${data}</script>`;
    for (const data of ['', '[]', '[{"subscriptionId":"s1","plan":"Gold (new)"}]']) {
        assert.doesNotThrow(() => util.validateRenderedMarkup(block(data)), data);
    }
    assert.throws(() => util.validateRenderedMarkup('<script id="existing-subs-data">[]</script>'));
    assert.throws(() => util.validateRenderedMarkup(block('[]').replace('existing-subs-data', 'other-data')));
    assert.throws(() => util.validateRenderedMarkup('<script type="application/json" id="homeDiscoverData">{"baseUrl":"a","b":"c"}</script>'));
});
