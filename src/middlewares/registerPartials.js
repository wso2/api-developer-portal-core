/*
 * Copyright (c) 2024-2026, Choreo Labs LLC. (https://choreolabs.com).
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
const path = require('path');
const config = require(process.cwd() + '/config.json');
const { renderMarkdown, sanitizeLandingHTML } = require('../utils/sanitizer');
const adminDao = require('../dao/admin');
const apiDao = require('../dao/apiMetadata');
const constants = require('../utils/constants');
const apiMetadataService = require('../services/apiMetadataService');
const util = require('../utils/util');
const templateEngine = require('../utils/templateEngine');
const { validationResult } = require('express-validator');
const logger = require('../config/logger');
const filePrefix = config.pathToContent;

/*
 * Prepares the partials of the page being requested: the organization's own header and
 * home, and the API document or landing content. They are bound to the request, so every
 * page rendered further down the chain picks them up and no other request does.
 */
const registerPartials = async (req, res, next) => {

  const rules = util.validateRequestParameters();
  for (let validation of rules) {
    await validation.run(req);
  }
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json(util.getErrors(errors));
  }
  if (config.mode === constants.DEV_MODE) {
    const pagePath = req.originalUrl.split(config.baseUrl + constants.ROUTE.VIEWS_PATH + req.params.viewName).pop();
    templateEngine.loadPortalPartials(filePrefix, [path.join('pages', pagePath, 'partials')]);
    return next();
  }

  const { orgName, viewName } = req.params;
  const partials = {};
  let devportalMode = constants.DEVPORTAL_MODE.DEFAULT;
  try {
    const orgDetails = await adminDao.getOrganization(orgName);
    devportalMode = orgDetails.ORG_CONFIG?.devportalMode;

    if (orgName && viewName) {
      const orgID = orgDetails.ORG_ID;
      Object.assign(partials, await loadThemePartials(orgID, viewName));
      if (!/views\/.+\/configure/i.test(req.originalUrl)) {
        if (req.originalUrl.includes(constants.ROUTE.API_DOCS_PATH) && req.params.docType && req.params.docName) {
          Object.assign(partials, await loadDocument(req, orgID));
        } else if (req.originalUrl.includes(constants.ROUTE.API_LANDING_PAGE_PATH)) {
          Object.assign(partials, await loadAPILandingContent(req, orgID));
        }
      }
    }
  } catch (error) {
    logger.error('Error while loading organization', { 
      error: error.message, 
      stack: error.stack,
      orgName,
      operation: 'registerPartials'
    });
    if (error.message === "API not found") {
      const templateContent = {
        errorMessage: constants.ERROR_MESSAGE.API_NOT_FOUND,
        baseUrl: '/' + orgName + constants.ROUTE.VIEWS_PATH + viewName,
        devportalMode: devportalMode,
        profile: req.isAuthenticated() ? util.toTemplateProfile(req.user) : null,
      }
      const html = util.renderTemplate('../pages/error-page/page.hbs', "./src/defaultContent/" + 'layout/main.hbs', templateContent, true, partials);
      return res.send(html);
    }
    return next(error);
  }
  return templateEngine.runWithPartials(partials, next);
};

// Pages take these from the stored theme. An API's own landing content replaces the theme's
// api-content. The Markdown and llms.txt partials are read where they are rendered.
const THEME_PAGE_PARTIALS = ['header', 'home', constants.FILE_NAME.API_CONTENT_PARTIAL_NAME];

const loadThemePartials = async (orgID, viewName) => {
  const stored = await adminDao.getOrgContent({
    orgId: orgID,
    fileType: 'partial',
    viewName: viewName
  });
  const partials = {};
  for (const file of stored) {
    const name = file.FILE_NAME.split(".")[0];
    if (THEME_PAGE_PARTIALS.includes(name)) {
      partials[name] = templateEngine.storedPartial(name, file.FILE_CONTENT.toString(constants.CHARSET_UTF8), { orgID, viewName });
    }
  }
  return partials;
};

/*
 * The API's own landing page HTML (`api-content.hbs`), if it has one, as the `api-content`
 * partial of the landing page. The HTML is cleaned up after the template is rendered.
 */
async function loadAPILandingContent(req, orgID) {

  const apiHandle = req.params.apiHandle;
  const apiID = await apiDao.getAPIId(orgID, apiHandle);
  if (apiID === undefined || apiID === null) {
    throw new Error("API not found");
  }
  //fetch markdown content for API if exists
  const markdownResponse = await apiDao.getAPIFile(constants.FILE_NAME.API_MD_CONTENT_FILE_NAME, constants.DOC_TYPES.API_LANDING, orgID, apiID);
  const markdownContent = markdownResponse !== null ? markdownResponse.API_FILE.toString("utf8") : "";
  const markdownHtml = markdownContent ? renderMarkdown(markdownContent) : "";

  let metaData = await apiMetadataService.getMetadataFromDB(orgID, apiID);
  if (metaData !== "") {
    const data = metaData ? JSON.stringify(metaData) : {};
    metaData = JSON.parse(data);
    //replace image urls
    let images = metaData.apiInfo.apiImageMetadata;
    for (const key in images) {
      let apiImageUrl = `${req.protocol}://${req.get('host')}${constants.ROUTE.DEVPORTAL_ASSETS_BASE_PATH}${orgID}${constants.ROUTE.API_FILE_PATH}${apiID}${constants.API_TEMPLATE_FILE_NAME}`
      const modifiedApiImageURL = apiImageUrl + images[key]
      images[key] = modifiedApiImageURL;
    }
  }
  //if hbs content available for API, render the hbs page
  let additionalAPIContentResponse = await apiDao.getAPIFile(constants.FILE_NAME.API_HBS_CONTENT_FILE_NAME, constants.DOC_TYPES.API_LANDING, orgID, apiID);
  if (additionalAPIContentResponse === null) {
    return {};
  }
  let html = "";
  try {
    html = sanitizeLandingHTML(templateEngine.renderStoredText(additionalAPIContentResponse.API_FILE.toString("utf8"), {
      apiContent: markdownHtml,
      apiMetadata: metaData
    }));
  } catch (error) {
    logger.warn('API landing content could not be rendered', { orgID, apiID, error: error.message });
  }
  return { [constants.FILE_NAME.API_CONTENT_PARTIAL_NAME]: () => html };
}

/*
 * The API document named in the URL, as the `api-doc` partial of the docs page. The HTML
 * is inserted as it is, so text such as {{token}} in a document shows as written.
 */
async function loadDocument(req, orgID) {

  const { apiHandle, docType, docName } = req.params;
  const apiID = await apiDao.getAPIId(orgID, apiHandle);
  if (apiID === undefined || apiID === null) {
    throw new Error("API not found");
  }
  const document = await apiDao.getAPIDocByName(constants.DOC_TYPES.DOC_ID + docType, docName + ".md", orgID, apiID);
  if (document === null) {
    const notFound = new Error('API document not found');
    notFound.status = 404;
    throw notFound;
  }
  const content = document.API_FILE.toString(constants.CHARSET_UTF8);
  const html = templateEngine.renderPortalTemplate('{{> api-doc }}', { apiMD: content ? renderMarkdown(content) : '' });
  return { [constants.FILE_NAME.API_DOC_PARTIAL_NAME]: () => html };
}

module.exports = registerPartials;
