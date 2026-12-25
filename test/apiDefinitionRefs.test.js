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

const test = require('node:test');
const assert = require('node:assert/strict');

const { assertSelfContained } = require('../src/utils/apiDefinitionRefs');

const withSchema = (schema) => ({ openapi: '3.0.3', paths: {}, components: { schemas: { Pet: schema } } });

test('accepts references inside the definition', () => {
    assert.doesNotThrow(() => assertSelfContained(withSchema({
        allOf: [{ $ref: '#/components/schemas/Animal' }],
        discriminator: { propertyName: 'kind', mapping: { dog: '#/components/schemas/Dog', cat: 'Cat' } },
        properties: { link: { type: 'string', example: 'https://example.com/pet.json' } },
    })));
});

test('rejects references to other files and addresses', () => {
    for (const reference of ['https://example.com/pet.json', 'http://localhost:8080/x', 'file:///tmp/a.json', './pet.yaml', 'pet.json#/Pet', '//example.com/a']) {
        assert.throws(() => assertSelfContained(withSchema({ $ref: reference })), /refers to other files/, reference);
        assert.throws(() => assertSelfContained(withSchema({ discriminator: { propertyName: 'k', mapping: { a: reference } } })), /refers to other files/, reference);
    }
    assert.throws(() => assertSelfContained({ paths: { '/a': { $ref: 'https://example.com/path.json' } } }), /refers to other files/);
});
