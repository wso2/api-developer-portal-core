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
 * Which APIs a visitor can see.
 *
 * The control plane decides for the APIs it manages. When it gives no answer - it cannot
 * be reached, or it does not accept the visitor's token - only public APIs are shown.
 * APIs it does not manage follow their own visibility: private ones are for members of
 * the organization.
 */
const config = require(process.cwd() + '/config.json');
const logger = require('../config/logger');
const constants = require('../utils/constants');
const util = require('../utils/util');
const { isOrgMember } = require('../middlewares/orgAccess');

const controlPlaneUrl = config.controlPlane?.url;

const isPublic = (api) =>
    (api.apiInfo?.visibility || constants.API_VISIBILITY.PUBLIC) === constants.API_VISIBILITY.PUBLIC;

/** MCP servers published through the registry have no control plane counterpart. */
const isRegistryMCP = (api) => api.apiInfo?.apiType === constants.API_TYPE.MCP && !api.apiReferenceID;

const isFederated = (api) => constants.FEDERATED_GATEWAY_VENDORS.includes(api.apiInfo?.gatewayVendor);

const isManagedByControlPlane = (api) =>
    config.controlPlane?.enabled !== false && !isFederated(api) && !isRegistryMCP(api);

/** Signed-in users of other organizations are visitors here, so their token is not sent. */
const isVisitor = (req, orgDetails) => Array.isArray(req.user?.authorizedOrgs)
    && !req.user.authorizedOrgs.includes(orgDetails.ORGANIZATION_IDENTIFIER);

async function askControlPlane(req, orgDetails, path) {
    req.cpOrgID = orgDetails.ORGANIZATION_IDENTIFIER;
    try {
        return await util.invokeApiRequest(req, 'GET', controlPlaneUrl + path, {}, null, isVisitor(req, orgDetails));
    } catch (error) {
        logger.warn('No answer from the control plane on API visibility, showing public APIs only', {
            orgID: orgDetails.ORG_ID, path, statusCode: error.statusCode, error: error.message
        });
        return null;
    }
}

/**
 * @param {object} req
 * @param {object} orgDetails organization row
 * @param {object[]} apis API metadata (APIDTO)
 * @returns {Promise<object[]>} the APIs the visitor can see
 */
async function filterVisibleAPIs(req, orgDetails, apis) {
    let answer = null;
    if (apis.some(isManagedByControlPlane)) {
        answer = await askControlPlane(req, orgDetails, '/apis?limit=1000');
    }
    const listed = Array.isArray(answer?.list) ? new Set(answer.list.map((api) => api.id)) : null;
    const isMember = isOrgMember(req.user, orgDetails);
    return apis.filter((api) => {
        if (isManagedByControlPlane(api)) {
            return listed ? listed.has(api.apiReferenceID) : isPublic(api);
        }
        return isPublic(api) || isMember;
    });
}

/**
 * @param {object} req
 * @param {object} orgDetails organization row
 * @param {object} api API metadata (APIDTO)
 * @returns {Promise<{allowed: boolean, detail: object|null}>} whether the visitor can see
 *          the API, and its details from the control plane when it returned them
 */
async function getAPIAccess(req, orgDetails, api) {
    if (!isManagedByControlPlane(api)) {
        return { allowed: isPublic(api) || isOrgMember(req.user, orgDetails), detail: null };
    }
    const detail = await askControlPlane(req, orgDetails, `/apis/${encodeURIComponent(api.apiReferenceID)}`);
    return { allowed: Boolean(detail) || isPublic(api), detail };
}

module.exports = { filterVisibleAPIs, getAPIAccess };
