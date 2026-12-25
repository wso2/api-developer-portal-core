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
 * Script allowlist for uploaded themes, split out of util.js.
 *
 * The function is pure - a string in, a CustomError or nothing out - but it used to live
 * beside util.js's `require('../dao/admin')`, which loads models/organization,
 * db/sequelize and finally `require(process.cwd() + '/config.json')` at import time.
 * config.json and secret.json are both gitignored, so anything that required util.js
 * could not be loaded on a fresh checkout: themeScripts.test.js failed on the CI runner
 * with MODULE_NOT_FOUND for config.json, and once that was stubbed from the samples,
 * cryptoUtil threw for a missing BILLING_KEY_ENCRYPTION_KEY.
 *
 * util.js re-exports this, so util.validateScripts and every existing caller are
 * unchanged. Keep this module free of anything that reads config or the database.
 */

const logger = require('../config/logger');
const { CustomError } = require('../utils/errors/customErrors');
const constants = require('../utils/constants');

/*
 * Inline event handlers used by the shipped theme and by the Bijira Console's copy of
 * it (public/default-org-theme). Exact matches, like the script lists below.
 */
const ALLOWED_EVENT_HANDLERS = [
    // layout/main.hbs
    "onclick=\"closeStripeCheckoutModal()\"",
    "onmouseover=\"this.style.backgroundColor='#f0f0f0'\"",
    "onmouseout=\"this.style.backgroundColor='transparent'\"",
    // pages/apis/partials/subscription-modal.hbs
    "onclick=\"closeModal('planModal-{{apiID}}')\"",
    "onclick=\"showSubscribeButtonLoading(this); updateSubscription('{{@root.orgID}}', '{{../appID}}', '{{../apiID}}', '{{#if ../refID}}{{../refID}}{{else}}{{../apiID}}{{/if}}', '{{policyID}}', '{{policyName}}', '{{../selectedPlan}}', '{{../subID}}')\"",
    "onclick=\"showSubscribeButtonLoading(this); subscribe('{{@root.orgID}}', '', '{{../apiID}}', '{{#if ../apiReferenceID}}{{../apiReferenceID}}{{else}}{{../apiID}}{{/if}}', '{{policyID}}', '{{policyName}}', this)\"",
    // pages/mcp-landing/partials
    "onclick=\"copyToken(this, 'mcp_config')\"",
    "onclick=\"copyToken(this, 'mcp_prod_url')\"",
    "onclick=\"this.classList.toggle('open')\"",
    // pages/mcp/partials/mcp-listing.hbs
    "onclick=\"window.location.href='{{../baseUrl}}/mcp/{{apiHandle}}'\"",
    // pages/api-flows/page.hbs
    "onclick=\"window.location.href='{{@root.baseUrl}}/api-workflows/{{this.handle}}';\"",
    // pages/subscriptions and pages/api-subscriptions partials
    "onclick=\"toggleListTokenVisibility('{{this.id}}')\"",
    "onclick=\"copySubscriptionToken('{{this.id}}')\"",
    "onclick=\"toggleSubscriptionStatus('{{@root.orgID}}', '{{this.id}}', '{{#if (eq this.status \"ACTIVE\")}}INACTIVE{{else}}ACTIVE{{/if}}')\"",
    "onclick=\"prepareDeleteSubscription('{{@root.orgID}}', '{{this.id}}', 'TOKEN_BASED')\"",
    "onclick=\"prepareDeleteSubscription('{{@root.orgID}}', '{{this.id}}', 'APP_BASED', '{{this.appId}}', '{{this.apiRefId}}')\"",
    "onclick=\"toggleSubscriptionStatus('{{../orgID}}', '{{this.id}}', '{{#if (eq this.status \"ACTIVE\")}}INACTIVE{{else}}ACTIVE{{/if}}')\"",
    "onclick=\"prepareDeleteSubscription('{{../orgID}}', '{{this.id}}', 'TOKEN_BASED')\"",
    "onclick=\"prepareDeleteSubscription('{{../orgID}}', '{{this.id}}', 'APP_BASED', '{{this.appId}}', '{{this.apiRefId}}')\"",
    // pages/api-landing/partials
    "onclick=\"copyToken(this, 'api_prod_url')\"",
    "onclick=\"copyToken(this, 'api_dev_url')\"",
    "onclick=\"toggleTokenVisibility('{{this.subscriptionId}}')\"",
    "onclick=\"copySubscriptionToken('{{this.subscriptionId}}')\"",
    "onclick=\"handlePlanSubscription(this)\"",
    "onclick=\"togglePlatformSubscriptionStatus('{{@root.orgID}}', '{{this.subscriptionId}}', '{{#if (eq this.status \"ACTIVE\")}}INACTIVE{{else}}ACTIVE{{/if}}')\"",
    "onclick=\"confirmDeletePlatformSubscription('{{@root.orgID}}', '{{this.subscriptionId}}')\"",
    "onclick=\"handleLandingPlanSubscription('{{@root.orgID}}', '{{../apiMetadata.apiID}}', '{{../apiMetadata.apiReferenceID}}', '{{policyID}}', '{{policyName}}', this)\"",
    // pages/billing/partials/billing-content.hbs
    "onclick=\"downloadAllInvoices()\"",
    "onclick=\"console.log('Button clicked!'); addPaymentMethod(); return false;\"",
    // Console api-landing partials (api-landing.hbs, subscription-plans.hbs)
    "onclick=\"subscribe('{{@root.orgID}}', '', '{{../apiMetadata.apiID}}', '{{../apiMetadata.apiReferenceID}}', '{{policyID}}', '{{policyName}}')\"",
    "onclick=\"showSubscribeButtonLoading(this); subscribe('{{@root.orgID}}', '', '{{../apiMetadata.apiID}}', '{{../apiMetadata.apiReferenceID}}', '{{policyID}}', '{{policyName}}')\"",
];

// Handlebars comments render to nothing, so checks run on the markup without them.
const HBS_COMMENT = /{{!--[\s\S]*?--}}|{{![\s\S]*?}}/g;
const HBS_EXPRESSION = /{{[\s\S]*?}}}?/g;

const stripComments = (text) => text.replace(HBS_COMMENT, '');
const stripExpressions = (text) => stripComments(text).replace(HBS_EXPRESSION, '');

const ALLOWED_HANDLERS_AS_WRITTEN = new Set(ALLOWED_EVENT_HANDLERS);
const ALLOWED_HANDLERS_RENDERED = new Set(ALLOWED_EVENT_HANDLERS.map(stripExpressions));

const HBS_CONDITION = /{{#(?:if|unless) [\s\S]*?}}([\s\S]*?)(?:{{else}}([\s\S]*?))?{{\/(?:if|unless)}}/g;
const JSON_BLOCK = /^<script\b[^>]*\stype="application\/json"/;
const JSON_EXPRESSION = /^{{{json/;

/*
 * Matches an allowed handler or script after rendering: the text as written, with one of
 * the two branches in place of a condition, and a plain value - no quotes, brackets or
 * character references - in place of each expression. A JSON helper in a JSON data block
 * writes any data; its output has no angle brackets.
 */
function renderedForm(text) {
    const isJsonBlock = JSON_BLOCK.test(text);
    const valueOf = (expression) => (isJsonBlock && JSON_EXPRESSION.test(expression) ? '[^<]*' : '[\\w .:/@-]*');
    const patternOf = (part) => {
        const values = (part.match(HBS_EXPRESSION) || []).map(valueOf);
        return part.split(HBS_EXPRESSION)
            .map((literal, index) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (values[index] || ''))
            .join('');
    };
    let pattern = '';
    let position = 0;
    for (const condition of text.matchAll(HBS_CONDITION)) {
        pattern += `${patternOf(text.slice(position, condition.index))}(?:${patternOf(condition[1])}|${patternOf(condition[2] || '')})`;
        position = condition.index + condition[0].length;
    }
    return new RegExp(`^${pattern}${patternOf(text.slice(position))}$`);
}

const matchesAny = (patterns) => ({ has: (text) => patterns.some((pattern) => pattern.test(text)) });
const RENDERED_HANDLERS = matchesAny(ALLOWED_EVENT_HANDLERS.map(renderedForm));

const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster', 'background']);
const ANIMATION_TAGS = new Set(['animate', 'set']);
// A scheme followed by an expression is blocked too, since the expression can render the colon.
const BLOCKED_URL = /^((javascript|vbscript)(:|{{)|data:text\/html)/;

const reject = (message, detail) => {
    logger.error(`Theme validation failed: ${message}`, { detail });
    throw new CustomError(400, constants.ERROR_CODE[400], `${message}: ${detail}`);
};

// Out-of-range, zero and surrogate references decode to U+FFFD, as in browsers.
const decodeReference = (code) => (code === 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)
    ? '\uFFFD'
    : String.fromCodePoint(code));

// The URL a browser would use: character references decoded, whitespace and controls dropped.
const normalizeUrl = (value) => value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => decodeReference(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec) => decodeReference(parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&(tab|newline);/gi, '')
    .split('')
    .filter((ch) => ch.charCodeAt(0) > 0x20)
    .join('')
    .toLowerCase();

const expressionKind = (text) => {
    if (/^{{~?\s*(else\b|\^\s*~?}})/.test(text)) return 'else';
    if (/^{{~?\s*[#^]/.test(text)) return 'open';
    if (/^{{~?\s*\//.test(text)) return 'close';
    return 'expression';
};

/*
 * True when adjacent names and expressions can render as one attribute name. Block
 * helpers around whole attributes and {{#if}}a{{else}}b{{/if}} alternatives render one name.
 */
function joinsNames(pieces) {
    let run = [];
    const runs = [run];
    pieces.forEach((piece, k) => {
        const prev = pieces[k - 1];
        if (prev && (prev.end !== piece.start || prev.hasValue)) {
            run = [];
            runs.push(run);
        }
        run.push(piece);
    });
    return runs.some((r) => {
        const names = r.filter((p) => p.kind === 'name').length;
        if (names === 0 || r.length === 1) return false;
        if (r.some((p) => p.kind === 'expression')) return true;
        if (names === 1) return false;
        return !(r[0].kind === 'open' && r[r.length - 1].kind === 'close'
            && r.slice(1, -1).every((p, k) => p.kind === (k % 2 ? 'else' : 'name')));
    });
}

/*
 * Start tags with their attributes. Quoted values and {{...}} expressions are kept
 * whole, so a value containing '>' or a space does not end the tag early.
 */
function readTags(html) {
    const tags = [];
    const tagStart = /<([a-zA-Z][a-zA-Z0-9:-]*)/g;
    let match;
    while ((match = tagStart.exec(html)) !== null) {
        const attributes = [];
        const pieces = [];
        let i = tagStart.lastIndex;
        while (i < html.length) {
            while (i < html.length && /[\s/]/.test(html[i])) i++;
            if (i >= html.length || html[i] === '>') break;
            if (html.startsWith('{{', i)) {
                const end = html.indexOf('}}', i + 2);
                const start = i;
                i = end < 0 ? html.length : end + (html[end + 2] === '}' ? 3 : 2);
                pieces.push({ kind: expressionKind(html.slice(start, i)), start, end: i });
                continue;
            }
            const start = i;
            while (i < html.length && !/[\s/>=]/.test(html[i]) && !html.startsWith('{{', i)) i++;
            if (i === start) {
                i++;
                continue;
            }
            const name = html.slice(start, i).toLowerCase();
            const namePiece = { kind: 'name', start, end: i, hasValue: false };
            pieces.push(namePiece);
            let value = null;
            let j = i;
            while (j < html.length && /\s/.test(html[j])) j++;
            if (html[j] === '=') {
                namePiece.hasValue = true;
                j++;
                while (j < html.length && /\s/.test(html[j])) j++;
                const quote = html[j];
                if (quote === '"' || quote === "'") {
                    let close = j + 1;
                    while (close < html.length && html[close] !== quote) {
                        if (html.startsWith('{{', close)) {
                            const end = html.indexOf('}}', close + 2);
                            close = end < 0 ? html.length : end + 2;
                        } else {
                            close++;
                        }
                    }
                    value = html.slice(j + 1, close);
                    i = close + 1;
                } else {
                    const valueStart = j;
                    while (j < html.length && !/[\s>]/.test(html[j])) j++;
                    value = html.slice(valueStart, j);
                    i = j;
                }
            }
            attributes.push({ name, value, text: html.slice(start, i) });
        }
        tags.push({ name: match[1].toLowerCase(), attributes, joinsNames: joinsNames(pieces) });
        tagStart.lastIndex = i;
    }
    return tags;
}

// {{jsString name}} and {{name}} write the same value, so a handler is listed once.
const withoutStringHelper = (text) => text.replace(/{{jsString /g, '{{');

function validateMarkup(html, allowedHandlers) {
    for (const tag of readTags(html)) {
        if (tag.joinsNames) {
            reject('Attribute names must not be built from template expressions', `<${tag.name}>`);
        }
        if (tag.name === 'base') {
            reject('Base elements are not allowed in uploaded themes', '<base>');
        }
        for (const attribute of tag.attributes) {
            if (/^on[a-z]/.test(attribute.name) && !allowedHandlers.has(withoutStringHelper(attribute.text))) {
                reject('Inline event handlers are not allowed in uploaded themes', attribute.text);
            }
            if (attribute.name === 'srcdoc') {
                reject('srcdoc attributes are not allowed in uploaded themes', attribute.text);
            }
            if (attribute.value !== null && URL_ATTRIBUTES.has(attribute.name) && BLOCKED_URL.test(normalizeUrl(attribute.value))) {
                reject('Script URLs are not allowed in uploaded themes', attribute.text);
            }
            if (ANIMATION_TAGS.has(tag.name) && attribute.name === 'attributename' && URL_ATTRIBUTES.has((attribute.value || '').trim().toLowerCase())) {
                reject('Animated links are not allowed in uploaded themes', attribute.text);
            }
            if (tag.name === 'meta' && attribute.name === 'http-equiv' && /refresh/i.test(attribute.value || '')) {
                reject('Meta refresh is not allowed in uploaded themes', attribute.text);
            }
        }
    }
}

const ALLOWED_SCRIPTS = new Set([
    "<script src='https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js'></script>",
    '<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>',
    '<script src="https://js.stripe.com/v3/"></script>',
    "<script src='/technical-scripts/search.js' defer></script>",
    "<script src='/technical-scripts/filter.js' defer></script>",
    "<script src='/technical-scripts/common.js' defer></script>",
    "<script src='/technical-scripts/subscription.js' defer></script>",
    "<script src='/technical-scripts/add-application-form.js' defer></script>",
    "<script src='/technical-scripts/platform-subscription.js' defer></script>",
    "<script src='/technical-scripts/subscription-modal.js' defer></script>",
    "<script src='/technical-scripts/subscriptions-page.js' defer></script>",
    "<script src='/technical-scripts/paginate.js' defer></script>",
    "<script src='/technical-scripts/platform-api-keys-page.js' defer></script>",
    '<script src="/technical-scripts/oauth2-key-generation.js" defer></script>',
    '<script src="/technical-scripts/api-key-generation.js" defer></script>',
    '<script src="/technical-scripts/billing.js" defer></script>',
    "<script src='/technical-scripts/delete-confirmation-modal.js' defer></script>",
    "<script src='/technical-scripts/api-flow-detail.js' defer></script>",
    "<script src='/technical-scripts/api-workflows.js' defer></script>",
    "<script src='/technical-scripts/api-agent-prompt.js' defer></script>",
    '<script src="/technical-scripts/home-discover.js" defer></script>',
    "<script src='/technical-scripts/home-particles.js' defer></script>",
    '<script src="/technical-scripts/particles.js" defer></script>',
    '<script src="https://cdn.jsdelivr.net/npm/@jentic/arazzo-ui@1.0.0-alpha.30/dist/arazzo-ui.js" integrity="sha256-OYzURPQLK+lup5rGo+IQmVbjWOjVgjURBWDDtMHIOaw=" crossorigin="anonymous"></script>',
    '<script src="https://cdn.jsdelivr.net/npm/js-yaml@4.1.0/dist/js-yaml.min.js" integrity="sha256-Rdw90D3AegZwWiwpibjH9wkBPwS9U4bjJ51ORH8H69c=" crossorigin="anonymous"></script>',
    '<script src="https://cdn.jsdelivr.net/npm/marked@13.0.3/marked.min.js" integrity="sha256-Wt6n2O5BpwD8zBS7nVAxBPBHDMF6hK0+Fn0/UlHq4No=" crossorigin="anonymous"></script>',
    '<script src="https://cdnjs.cloudflare.com/ajax/libs/dompurify/3.2.7/purify.min.js" integrity="sha512-78KH17QLT5e55GJqP76vutp1D2iAoy06WcYBXB6iBCsmO6wWzx0Qdg8EDpm8mKXv68BcvHOyeeP4wxAL0twJGQ==" crossorigin="anonymous"></script>',
]);
const ALLOWED_INLINE_SCRIPTS = new Set([
    // Reo analytics loader (src/defaultContent/layout/main.hbs)
    "<script type=\"text/javascript\">\n      !function(){var e,t,n;e=\"{{portalConfigs.reoClientID}}\",t=function(){Reo.init({clientID:\"{{portalConfigs.reoClientID}}\"})},(n=document.createElement(\"script\")).src=\"https://static.reo.dev/\"+e+\"/reo.js\",n.defer=!0,n.onload=t,document.head.appendChild(n)}();\n    </script>",
    // Token-map JSON data island (api-landing/partials/api-subscription-plans.hbs)
    "<script id=\"token-map-data\" type=\"application/json\">{{{jsonSafePlatformSubscriptions ../platformSubscriptions}}}</script>",
    // Token-meta bootstrap (api-landing/partials/api-subscription-plans.hbs)
    "<script>\n                    (function() {\n                        var data = JSON.parse(document.getElementById('token-map-data').textContent || '[]');\n                        window.__tokenMeta = window.__tokenMeta || {};\n                        data.forEach(function(sub) {\n                            // store only non-sensitive metadata and masked token\n                            window.__tokenMeta[sub.subscriptionId] = {\n                                maskedToken: sub.maskedToken,\n                                customerName: sub.customerName,\n                                subscriptionPlanName: sub.subscriptionPlanName,\n                                status: sub.status\n                            };\n                        });\n                        // expose orgID for on-demand fetches\n                        window.__subscriptionOrgID = \"{{@root.orgID}}\";\n                    })();\n                </script>",
    // Existing-subs JSON data island (api-landing/partials/api-subscription-plans.hbs)
    "<script id=\"existing-subs-data\" type=\"application/json\">{{{json platformSubscriptions}}}</script>",
    "<script id=\"existing-subs-data\" type=\"application/json\">{{{jsonSafePlatformSubscriptions platformSubscriptions}}}</script>",
    // API flows JSON data island (pages/api-flows/page.hbs)
    "<script type=\"application/json\" id=\"apiFlowsDataContainer\">{{{json apiFlows}}}</script>",
    /* AI agent data islands. These are exact-string matches, so they have to track
       the pages byte for byte: main added the apiPath key to both pages (the
       shared script reads data.apiPath to choose /api/ or /mcp/ for the markdown
       route), which put both templates outside this list until these entries were
       updated - and a template that is not on it is a 400 from the theme upload
       endpoint, so a customer editing the default theme could not re-upload it. */
    // pages/api-landing/page.hbs
    "<script type=\"application/json\" id=\"apiAgentData\">{\"baseUrl\":\"{{baseUrl}}\",\"apiHandle\":\"{{apiMetadata.apiHandle}}\",\"apiPath\":\"api\"}</script>",
    // pages/mcp-landing/page.hbs
    "<script type=\"application/json\" id=\"apiAgentData\">{\"baseUrl\":\"{{baseUrl}}\",\"apiHandle\":\"{{apiMetadata.apiHandle}}\",\"apiPath\":\"mcp\"}</script>",
    // Home discover data island (pages/home/page.hbs)
    "<script type=\"application/json\" id=\"homeDiscoverData\">{\"baseUrl\":\"{{baseUrl}}\"}</script>",
    // Existing-subs bootstrap (api-landing/partials/api-subscription-plans.hbs)
    "<script>\n                (function() {\n                    window.__subscriptionOrgID = window.__subscriptionOrgID || \"{{@root.orgID}}\";\n                    var raw = document.getElementById('existing-subs-data').textContent || '[]';\n                    try {\n                        var parsed = JSON.parse(raw);\n                        window.existingPlatformSubscriptions = parsed.map(function(sub) {\n                            return { subscriptionId: sub.subscriptionId, subscriptionPlanName: sub.subscriptionPlanName, status: sub.status };\n                        });\n                    } catch (e) {\n                        window.existingPlatformSubscriptions = [];\n                    }\n                })();\n            </script>",
    // tokenMap + orgID bootstrap (api-subscriptions/partials/api-subscription-list.hbs
    // and subscriptions/partials/subscription-list.hbs)
    "<script>\n                window.__tokenMap = window.__tokenMap || {};\n                window.__subscriptionOrgID = \"{{@root.orgID}}\";\n            </script>",
    // Modal click handler (apis/partials/api-listing.hbs)
    "<script>\n    (function(){\n      function findClosest(el, selector){\n        while(el && el !== document){\n          if(el.matches && el.matches(selector)) return el;\n          el = el.parentNode;\n        }\n        return null;\n      }\n\n      document.addEventListener('click', function(e){\n        var modalTrigger = findClosest(e.target, '[data-modal]');\n        if(modalTrigger){\n          e.preventDefault();\n          if(modalTrigger.classList.contains('is-readonly') || modalTrigger.getAttribute('aria-disabled') === 'true'){\n            return;\n          }\n          if(typeof loadModal === 'function'){\n            loadModal(modalTrigger.getAttribute('data-modal'));\n          } else {\n            var id = modalTrigger.getAttribute('data-modal');\n            var el = document.getElementById(id);\n            if(el) {\n              el.style.display = 'flex';\n              document.body.classList.add('modal-open');\n              if(typeof prepareSubscriptionModal === 'function') {\n                try { prepareSubscriptionModal(id); } catch(err) { /* noop */ }\n              }\n            }\n          }\n          return;\n        }\n\n        var nav = findClosest(e.target, '[data-href]');\n        if(nav){\n          var href = nav.getAttribute('data-href');\n          if(href){ window.location.href = href; }\n        }\n      }, false);\n    })();\n  </script>",
]);

const RENDERED_INLINE_SCRIPTS = matchesAny([...ALLOWED_INLINE_SCRIPTS].map(renderedForm));
const SCRIPT_ELEMENT = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;

/** Checks every script element against the lists above and returns the markup without them. */
function checkScriptElements(markup, inlineScripts) {
    for (const [element] of markup.matchAll(SCRIPT_ELEMENT)) {
        const script = element.trim();
        const openingTag = script.match(/^<script\b[^>]*>/i)?.[0] || '';
        const hasSrc = /\bsrc\s*=/i.test(openingTag);

        if (!hasSrc) {
            const isEmpty = /^<script[^>]*>\s*<\/script>$/i.test(script);
            if (!isEmpty && !inlineScripts.has(script)) {
                reject('Inline scripts are not allowed in uploaded themes', script);
            }
        } else if (!ALLOWED_SCRIPTS.has(script)) {
            reject('Additional scripts not allowed', script);
        }
    }
    const withoutScripts = markup.replace(SCRIPT_ELEMENT, '');
    if (/<script\b/i.test(withoutScripts)) {
        reject('Script tags must be closed in uploaded themes', '<script>');
    }
    return withoutScripts;
}

/**
 * Checks the HTML that a stored theme template rendered to. Same rules as validateScripts,
 * which sees the template source on upload.
 *
 * @param {string} html
 * @param {string} [marker] prefix of the placeholders for the portal's own HTML. They are
 *        replaced later, so they must stand where an element can stand.
 */
function validateRenderedMarkup(html, marker) {
    // Braces have no special meaning in rendered HTML, but readTags() treats them as expressions.
    const withoutScripts = checkScriptElements(html, RENDERED_INLINE_SCRIPTS).replace(/{{|}}/g, '  ');
    validateMarkup(withoutScripts, RENDERED_HANDLERS);
    if (marker && readTags(withoutScripts).some((tag) => tag.attributes.some((attribute) => attribute.text.includes(marker)))) {
        reject('Page parts must not be placed inside a tag', marker);
    }
}

function validateScripts(strContent) {
    try {
        const markup = stripComments(strContent);
        const withoutScripts = checkScriptElements(markup, ALLOWED_INLINE_SCRIPTS);
        const expressionInTagName = withoutScripts.match(/<\/?[a-zA-Z0-9:-]*{{/);
        if (expressionInTagName) {
            reject('Tag names must not contain template expressions', expressionInTagName[0]);
        }
        validateMarkup(withoutScripts, ALLOWED_HANDLERS_AS_WRITTEN);
        validateMarkup(stripExpressions(withoutScripts), ALLOWED_HANDLERS_RENDERED);
    } catch (error) {
        if (!(error instanceof CustomError)) {
            logger.error("Error occurred while validating scripts", {
                error: error.message,
                description: error.description,
                stack: error.stack,
            });
        }
        throw error;
    }
}

module.exports = {
    validateScripts,
    validateRenderedMarkup,
};
