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
 * Rendering of templates that organizations store in the portal: theme partials, the theme
 * layout and API landing pages.
 *
 * They have their own Handlebars instance, which supports the syntax that themes use:
 * expressions, blocks, the portal helpers and the partials every page shares. The portal's
 * own pages and partials are rendered with the default instance.
 */
const Handlebars = require('handlebars');
const { registerHelpers } = require('./handlebarsHelpers');

const storedTemplates = Handlebars.create();
registerHelpers(storedTemplates);
storedTemplates.unregisterHelper('log');
const knownHelpers = Object.fromEntries(Object.keys(storedTemplates.helpers).map((name) => [name, true]));

// The portal partials a stored template can include. Rendered with the default instance.
const SHARED_PARTIALS = ['header', 'sidebar', 'footer', 'delete-confirmation', 'alert', 'warning'];
const rendering = new Set();
const sharedPartials = Object.fromEntries(SHARED_PARTIALS.map((name) => {
    const include = Handlebars.compile(`{{> ${name} }}`);
    return [name, (context) => {
        if (rendering.has(name)) {
            throw new Error(`Partial "${name}" includes itself`);
        }
        rendering.add(name);
        try {
            return include(context);
        } finally {
            rendering.delete(name);
        }
    }];
}));

const DATA_VARIABLES = new Set(['root', 'index', 'key', 'first', 'last']);
const SUPPORTED_NODES = new Set([
    'Program', 'ContentStatement', 'CommentStatement', 'MustacheStatement', 'BlockStatement',
    'PartialStatement', 'SubExpression', 'PathExpression', 'Hash', 'HashPair', 'StringLiteral',
    'NumberLiteral', 'BooleanLiteral', 'UndefinedLiteral', 'NullLiteral',
]);
const LOOP_FREE_BLOCKS = new Set(['if', 'unless', 'with', 'let', 'in', 'compare', 'and', 'startsWith']);
const MAX_LOOP_DEPTH = 4;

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

/**
 * Renders a stored template.
 *
 * @param {string} source template source
 * @param {object} context
 * @returns {string} the rendered text
 */
function renderStoredTemplate(source, context) {
    const template = Handlebars.parse(source);
    assertSupportedSyntax(template);
    return storedTemplates.compile(template, { knownHelpers, knownHelpersOnly: true })(context, {
        partials: sharedPartials,
    });
}

module.exports = { renderStoredTemplate };
