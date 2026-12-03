/*
 * Copyright (c) 2026, WSO2 LLC. (http://www.wso2.com) All Rights Reserved.
 *
 * WSO2 LLC. licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/*
 * The user fields page templates and theme partials receive as `profile`.
 * Session data outside this list stays on the server.
 */
const TEMPLATE_PROFILE_FIELDS = ['firstName', 'lastName', 'email', 'imageURL', 'isAdmin'];

function toTemplateProfile(user) {
    if (!user || typeof user !== 'object') {
        return null;
    }
    const profile = {};
    for (const field of TEMPLATE_PROFILE_FIELDS) {
        if (user[field] !== undefined) {
            profile[field] = user[field];
        }
    }
    if (profile.imageURL === undefined && user.picture !== undefined) {
        profile.imageURL = user.picture;
    }
    return profile;
}

module.exports = { toTemplateProfile, TEMPLATE_PROFILE_FIELDS };
