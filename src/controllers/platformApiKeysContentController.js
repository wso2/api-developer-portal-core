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
const { renderTemplateFromAPI, renderTemplate, toTemplateProfile } = require('../utils/util');
const config = require(process.cwd() + '/config.json');
const logger = require('../config/logger');
const constants = require('../utils/constants');
const adminDao = require('../dao/admin');
const apiDao = require('../dao/apiMetadata');
const util = require('../utils/util');
const { getAPIAccess } = require('../services/apiVisibilityService');
const apiMetadataService = require('../services/apiMetadataService');
const { shouldShowPlatformApiKeysNav } = require('../services/platformApiKeysNavService');
const { getSessionCsrfToken } = require('../middlewares/csrfProtection');

const controlPlaneUrl = config.controlPlane.url;

const loadAPIPlatformApiKeys = async (req, res) => {
    let html;
    const { orgName, viewName, apiHandle } = req.params;

    try {
        const orgDetails = await adminDao.getOrganization(orgName);
        const orgID = orgDetails.ORG_ID;
        const cpOrgID = orgDetails.ORGANIZATION_IDENTIFIER;
        req.cpOrgID = cpOrgID;

        if (!req.user) {
            return res.redirect(`/${orgName}${constants.ROUTE.VIEWS_PATH}${viewName}/login`);
        }
        const devportalMode = orgDetails.ORG_CONFIG?.devportalMode || constants.DEVPORTAL_MODE.DEFAULT;

        const apiID = await apiDao.getAPIId(orgID, apiHandle);
        if (!apiID) {
            const templateContent = {
                baseUrl: '/' + orgName + constants.ROUTE.VIEWS_PATH + viewName,
                devportalMode: devportalMode,
                errorMessage: constants.ERROR_MESSAGE.API_NOT_FOUND,
                profile: req.isAuthenticated() ? toTemplateProfile(req.user) : null,
            };
            html = renderTemplate('../pages/error-page/page.hbs', "./src/defaultContent/" + 'layout/main.hbs', templateContent, true);
            return res.status(404).send(html);
        }
        let metaData = await apiMetadataService.getMetadataFromDB(orgID, apiID, viewName);
        if (metaData && typeof metaData === 'object') {
            metaData = JSON.parse(JSON.stringify(metaData));
            const images = metaData.apiInfo?.apiImageMetadata;
            if (images) {
                for (const key in images) {
                    images[key] = `${constants.ROUTE.DEVPORTAL_ASSETS_BASE_PATH}${orgID}${constants.ROUTE.API_FILE_PATH}${apiID}${constants.API_TEMPLATE_FILE_NAME}${images[key]}`;
                }
            }
        } else {
            metaData = null;
        }

        if (metaData && !(await getAPIAccess(req, orgDetails, metaData)).allowed) {
            html = renderTemplate('../pages/error-page/page.hbs', "./src/defaultContent/" + 'layout/main.hbs', {
                baseUrl: '/' + orgName + constants.ROUTE.VIEWS_PATH + viewName,
                devportalMode: devportalMode,
                errorMessage: constants.ERROR_MESSAGE.UNAUTHORIZED_API,
                profile: req.isAuthenticated() ? toTemplateProfile(req.user) : null,
            }, true);
            return res.status(403).send(html);
        }
        const showPlatformApiKeysNav = await shouldShowPlatformApiKeysNav(req, metaData, null);
        if (!showPlatformApiKeysNav) {
            const templateContent = {
                baseUrl: '/' + orgName + constants.ROUTE.VIEWS_PATH + viewName,
                devportalMode: devportalMode,
                errorMessage:
                    'API Keys are not available for this API. They require a Platform Gateway API with API Key security enabled.',
                profile: req.isAuthenticated() ? toTemplateProfile(req.user) : null,
            };
            html = renderTemplate('../pages/error-page/page.hbs', "./src/defaultContent/" + 'layout/main.hbs', templateContent, true);
            return res.status(404).send(html);
        }

        const apiRefId = metaData?.apiReferenceID || apiID;

        let platformApiKeys = [];
        let platformApiKeysCount = 0;
        let platformApiKeysLoadError = false;
        if (config.controlPlane?.enabled !== false) {
            try {
                const cpResponse = await util.invokeApiRequest(
                    req,
                    'GET',
                    `${controlPlaneUrl}/platform-api-keys?apiId=${encodeURIComponent(apiRefId)}`
                );
                platformApiKeys = cpResponse.items || [];
                platformApiKeysCount = cpResponse.count != null ? cpResponse.count : platformApiKeys.length;
            } catch (cpError) {
                platformApiKeysLoadError = true;
                logger.warn('Failed to load platform API keys from CP', {
                    error: cpError.message,
                    statusCode: cpError.response?.status,
                    responseData: cpError.response?.data,
                    orgID,
                    apiHandle,
                    apiRefId
                });
            }
        }

        const profile = {
            firstName: req.user.firstName,
            lastName: req.user.lastName,
            email: req.user.email,
            imageURL: req.user.picture || req.user.imageURL || '/images/default-profile.png',
            isAdmin: req.user.isAdmin,
        };

        const templateContent = {
            baseUrl: '/' + orgName + constants.ROUTE.VIEWS_PATH + viewName,
            profile: profile,
            devportalMode: devportalMode,
            orgID: orgID,
            platformApiKeys: platformApiKeys,
            platformApiKeysCount: platformApiKeysCount,
            platformApiKeysLoadError,
            apiMetadata: metaData,
            apiHandle: apiHandle,
            isReadOnlyMode: config.readOnlyMode,
            showPlatformApiKeysNav,
            csrfToken: getSessionCsrfToken(req),
        };

        html = await renderTemplateFromAPI(templateContent, orgID, orgName, 'pages/api-platform-keys', viewName);
        res.send(html);
    } catch (error) {
        logger.error('Error loading API platform API keys page', {
            error: error.message,
            stack: error.stack,
            orgName,
            apiHandle
        });
        const templateContent = {
            baseUrl: '/' + orgName + constants.ROUTE.VIEWS_PATH + viewName,
            devportalMode: constants.DEVPORTAL_MODE.DEFAULT,
            errorMessage: constants.ERROR_MESSAGE.COMMON_ERROR_MESSAGE,
        };
        html = renderTemplate('../pages/error-page/page.hbs', "./src/defaultContent/" + 'layout/main.hbs', templateContent, true);
        res.status(500).send(html);
    }
};

module.exports = { loadAPIPlatformApiKeys };
