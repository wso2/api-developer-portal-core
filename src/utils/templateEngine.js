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
 * Page rendering.
 *
 * Two kinds of templates are rendered, each with its own Handlebars instance:
 *
 * - The portal's own pages and partials, read from disk (renderPortalTemplate).
 * - Templates stored per organization: theme partials, the theme layout and API landing
 *   pages (renderStoredMarkup, renderStoredText). They support the Handlebars syntax that
 *   themes use - expressions, blocks, the portal helpers and the shared page partials.
 *
 * Partials that differ per request, such as an organization's header, are kept with the
 * request (runWithPartials) and never registered on a shared instance, so pages rendered
 * at the same time do not affect each other.
 *
 * Keep this module free of anything that reads config or the database.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const Handlebars = require('handlebars');
const logger = require('../config/logger');
const constants = require('./constants');
const { registerHelpers } = require('./handlebarsHelpers');
const { validateRenderedMarkup } = require('./scriptValidation');

const INTERNAL_PAGES = path.join(__dirname, '..', 'pages');
const DEFAULT_CONTENT = './src/defaultContent';

// Partial directories of the theme, in registration order.
const THEME_PARTIAL_DIRS = [
    'partials',
    'pages/home/partials',
    'pages/api-landing/partials',
    'pages/apis/partials',
    'pages/docs/partials',
    'pages/mcp/partials',
    'pages/mcp-landing/partials',
    'pages/subscriptions/partials',
    'pages/billing/partials',
    'pages/api-subscriptions/partials',
    'pages/api-platform-keys/partials',
    'pages/llms-txt/partials',
    'pages/mcps/partials',
];

// Partials a stored template can include: the parts every page shares.
const SHARED_PARTIALS = ['header', 'sidebar', 'footer', 'delete-confirmation', 'alert', 'warning'];

const COMPILE_CACHE_SIZE = 500;

const portalEngine = Handlebars.create();
registerHelpers(portalEngine);

const storedEngine = Handlebars.create();
registerHelpers(storedEngine);
storedEngine.unregisterHelper('log');
const storedHelperNames = Object.fromEntries(Object.keys(storedEngine.helpers).map((name) => [name, true]));

const requestPartials = new AsyncLocalStorage();
let partialsLoaded = false;

/** Compiles through a bounded cache: the most recently used sources are kept. */
function cachedCompiler(compile) {
    const compiled = new Map();
    return (source) => {
        let template = compiled.get(source);
        if (template) {
            compiled.delete(source);
        } else {
            template = compile(source);
        }
        compiled.set(source, template);
        if (compiled.size > COMPILE_CACHE_SIZE) {
            compiled.delete(compiled.keys().next().value);
        }
        return template;
    };
}

const compilePortal = cachedCompiler((source) => portalEngine.compile(source));

function registerPartialDir(dir) {
    if (!fs.existsSync(dir)) {
        return;
    }
    for (const file of fs.readdirSync(dir)) {
        if (file.endsWith('.hbs')) {
            const source = fs.readFileSync(path.join(dir, file), constants.CHARSET_UTF8);
            portalEngine.registerPartial(path.basename(file, '.hbs'), compilePortal(source));
        }
    }
}

/**
 * Registers the partials that ship with the portal. Runs once, on the first render;
 * design mode calls it per request to pick up edits.
 *
 * @param {string} [contentRoot] theme directory, relative to the working directory
 * @param {string[]} [extraDirs] further partial directories inside contentRoot
 */
function loadPortalPartials(contentRoot = DEFAULT_CONTENT, extraDirs = []) {
    registerPartialDir(path.join(INTERNAL_PAGES, 'partials'));
    for (const entry of fs.readdirSync(INTERNAL_PAGES, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            registerPartialDir(path.join(INTERNAL_PAGES, entry.name, 'partials'));
        }
    }
    for (const dir of [...THEME_PARTIAL_DIRS, ...extraDirs]) {
        registerPartialDir(path.join(process.cwd(), contentRoot, dir));
    }
    partialsLoaded = true;
}

/**
 * Runs `callback` with partials that apply to the current request only. They win over
 * the portal's own partials of the same name.
 *
 * @param {Object<string, Function>} partials name -> (context) => html
 */
function runWithPartials(partials, callback) {
    return requestPartials.run(partials, callback);
}

/**
 * Renders one of the portal's own templates.
 *
 * @param {string} source template source, from disk
 * @param {object} context
 * @param {Object<string, Function>} [partials] partials for this render only
 */
function renderPortalTemplate(source, context, partials) {
    if (!partialsLoaded) {
        loadPortalPartials();
    }
    return compilePortal(source)(context, {
        partials: { ...requestPartials.getStore(), ...partials },
    });
}

const LOOP_FREE_BLOCKS = new Set(['if', 'unless', 'with', 'let', 'in', 'compare', 'and', 'startsWith']);
const MAX_LOOP_DEPTH = 4;
const DATA_VARIABLES = new Set(['root', 'index', 'key', 'first', 'last']);
const SUPPORTED_NODES = new Set([
    'Program', 'ContentStatement', 'CommentStatement', 'MustacheStatement', 'BlockStatement',
    'PartialStatement', 'SubExpression', 'PathExpression', 'Hash', 'HashPair', 'StringLiteral',
    'NumberLiteral', 'BooleanLiteral', 'UndefinedLiteral', 'NullLiteral',
]);

/** Throws when a stored template uses syntax that themes and landing pages do not support. */
function assertSupportedSyntax(node, loopDepth = 0) {
    if (!SUPPORTED_NODES.has(node.type)) {
        throw new Error(`${node.type} is not supported in stored templates`);
    }
    if (node.type === 'PartialStatement' && !SHARED_PARTIALS.includes(node.name.original)) {
        throw new Error(`Partial "${node.name.original}" is not available to stored templates`);
    }
    if (node.type === 'PathExpression' && node.data && !DATA_VARIABLES.has(node.parts[0])) {
        throw new Error(`@${node.parts[0]} is not available to stored templates`);
    }
    let depth = loopDepth;
    if (node.type === 'BlockStatement' && !LOOP_FREE_BLOCKS.has(node.path.original)) {
        depth += 1;
        if (depth > MAX_LOOP_DEPTH) {
            throw new Error('Too many nested blocks in a stored template');
        }
    }
    for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
            if (child && typeof child.type === 'string' && child.loc) {
                assertSupportedSyntax(child, depth);
            }
        }
    }
}

const compileStored = cachedCompiler((source) => {
    const ast = Handlebars.parse(source);
    assertSupportedSyntax(ast);
    return storedEngine.compile(ast, { knownHelpers: storedHelperNames, knownHelpersOnly: true });
});

/** The shared partials that ship with the portal, whatever the current request overrides. */
function portalSharedPartials() {
    if (!partialsLoaded) {
        loadPortalPartials();
    }
    return Object.fromEntries(SHARED_PARTIALS.map((name) => [name, portalEngine.partials[name]]));
}

/**
 * Renders a stored template whose output is plain text (Markdown, llms.txt), or HTML that
 * the caller cleans up afterwards. The shared partials it includes are the portal's own.
 */
function renderStoredText(source, context) {
    const included = portalSharedPartials();
    const partials = {};
    for (const name of SHARED_PARTIALS) {
        partials[name] = (partialContext) => renderPortalTemplate(`{{> ${name} }}`, partialContext, included);
    }
    return compileStored(source)(context, { partials });
}

/**
 * Renders a stored theme template to HTML and checks the result against the rules for
 * themes, the same ones that apply on upload.
 *
 * HTML that comes from the portal itself - the shared partials and the page body - is put
 * in after the check, at the place where the template included it. A layout gets the
 * partials of the request; a stored partial gets the portal's own, so it cannot include
 * itself.
 *
 * @param {string} source
 * @param {object} context
 * @param {string} [body] page HTML, for layouts
 */
function renderStoredMarkup(source, context, body) {
    const marker = `part${crypto.randomBytes(12).toString('hex')}n`;
    const parts = [];
    const keep = (html) => `${marker}${parts.push(html) - 1}n`;

    const isLayout = body !== undefined;
    const included = isLayout ? undefined : portalSharedPartials();
    const partials = {};
    for (const name of SHARED_PARTIALS) {
        partials[name] = (partialContext) => keep(renderPortalTemplate(`{{> ${name} }}`, partialContext, included));
    }
    const data = isLayout ? { ...context, body: keep(body) } : context;
    const html = compileStored(source)(data, { partials });
    validateRenderedMarkup(html, marker);
    return html.replace(new RegExp(`${marker}(\\d+)n`, 'g'), (match, index) => parts[index]);
}

/**
 * Wraps a stored theme partial for runWithPartials. The portal's own partial is shown
 * when the stored one cannot be rendered.
 */
function storedPartial(name, source, details = {}) {
    return (context) => {
        try {
            return renderStoredMarkup(source, context);
        } catch (error) {
            logger.warn('Stored theme partial could not be rendered, using the default one', {
                ...details, partial: name, error: error.description || error.message
            });
            return renderPortalTemplate(`{{> ${name} }}`, context, { [name]: portalEngine.partials[name] });
        }
    };
}

module.exports = {
    THEME_PARTIAL_DIRS,
    loadPortalPartials,
    runWithPartials,
    renderPortalTemplate,
    renderStoredText,
    renderStoredMarkup,
    storedPartial,
};
