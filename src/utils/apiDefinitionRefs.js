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

const EXTERNAL_REFERENCE_MESSAGE = 'The API definition refers to other files. '
    + 'Include them in the definition to generate an SDK.';

const isInternal = (reference) => reference.startsWith('#');

// A discriminator maps values to schema names or to references.
const isSchemaName = (value) => /^[A-Za-z0-9._-]+$/.test(value) && !/\.(json|ya?ml)$/i.test(value);

/**
 * Throws when an API definition refers to anything outside itself. The SDK generator works
 * on the definition alone, it does not load other files or addresses.
 */
function assertSelfContained(definition) {
    const pending = [definition];
    while (pending.length > 0) {
        const node = pending.pop();
        if (!node || typeof node !== 'object') {
            continue;
        }
        const mapping = node.discriminator?.mapping;
        const external = (typeof node.$ref === 'string' && !isInternal(node.$ref))
            || (typeof node.operationRef === 'string' && !isInternal(node.operationRef))
            || (mapping && typeof mapping === 'object' && Object.values(mapping)
                .some((value) => typeof value === 'string' && !isInternal(value) && !isSchemaName(value)));
        if (external) {
            throw new Error(EXTERNAL_REFERENCE_MESSAGE);
        }
        pending.push(...Object.values(node));
    }
}

module.exports = { assertSelfContained, EXTERNAL_REFERENCE_MESSAGE };
