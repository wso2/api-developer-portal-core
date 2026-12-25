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
const fs = require('fs');
const exphbs = require('express-handlebars');
const config = require(process.cwd() + '/config.json');
const { renderMarkdown, sanitizeLandingHTML } = require('../utils/sanitizer');
const adminDao = require('../dao/admin');
const apiDao = require('../dao/apiMetadata');
const constants = require('../utils/constants');
const apiMetadataService = require('../services/apiMetadataService');
const util = require('../utils/util');
const { renderStoredTemplate } = require('../utils/storedTemplates');
const { validationResult } = require('express-validator');
const logger = require('../config/logger');
const filePrefix = config.pathToContent;
const hbs = exphbs.create({});

const registerPartials = async (req, res, next) => {

  const rules = util.validateRequestParameters();
  for (let validation of rules) {
    await validation.run(req);
  }
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json(util.getErrors(errors));
  }
  registerInternalPartials(req);
  if (config.mode === constants.DEV_MODE) {
    registerAllPartialsFromFile(config.baseUrl + constants.ROUTE.VIEWS_PATH + req.params.viewName, req, filePrefix);
  } else {
    let matchURL = req.originalUrl;
    if (req.session.returnTo) {
      matchURL = req.session.returnTo;
    }
    let devportalMode = constants.DEVPORTAL_MODE.DEFAULT;

    try {
      const orgDetails = await adminDao.getOrganization(req.params.orgName);
      devportalMode = orgDetails.ORG_CONFIG?.devportalMode;
      
      const isViewConfigure = req.params.orgName && req.params.orgName !== "portal"
        && req.params.viewName && /views\/.+\/configure/i.test(matchURL);
      const isNonConfigure = req.params.orgName && req.params.orgName !== "portal"
        && req.params.viewName && (!(/views\/.+\/configure/i.test(matchURL)));

      if (isNonConfigure || isViewConfigure) {
        const baseUrl = config.baseUrl + "/" + req.params.orgName + constants.ROUTE.VIEWS_PATH + req.params.viewName;
        await registerAllPartialsFromFile(baseUrl, req, './src/defaultContent');

        if (isNonConfigure) {
          const orgID = await adminDao.getOrgId(req.params.orgName);
          await registerPartialsFromAPI(req);
          //register doc page partials
          if (req.originalUrl.includes(constants.ROUTE.API_DOCS_PATH) && req.params.docType && req.params.docName) {
            await registerDocsPageContent(req, orgID);
          } else if (req.originalUrl.includes(constants.ROUTE.API_LANDING_PAGE_PATH)) {
            await registerAPILandingContent(req, orgID);
          }
        }
      }
    } catch (error) {
      logger.error('Error while loading organization', { 
        error: error.message, 
        stack: error.stack,
        orgName: req.params.orgName,
        operation: 'registerPartials'
      });
      if (error.message === "API not found") {
        let templateContent = {
          errorMessage: constants.ERROR_MESSAGE.API_NOT_FOUND,
          baseUrl: '/' + req.params.orgName + constants.ROUTE.VIEWS_PATH + req.params.viewName,
          devportalMode: devportalMode,
          profile: req.isAuthenticated() ? util.toTemplateProfile(req.user) : null,
        }
        const html = util.renderTemplate('../pages/error-page/page.hbs', "./src/defaultContent/" + 'layout/main.hbs', templateContent, true);
        return res.send(html);
      }
      next(error);
    }
  }
  next();
};

const registerInternalPartials = async (req) => {

  const partialsDir = path.join(path.join(require.main.filename, '..', '/pages/partials'));
  const getDirectories = source =>
    fs.readdirSync(source, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => path.join(source, dirent.name));

  const partialsDirs = [partialsDir, ...getDirectories(path.join(require.main.filename, '..', '/pages')).map(dir => path.join(dir, 'partials'))];
  for (const dir of partialsDirs) {
    if (fs.existsSync(dir)) {
      fs.readdirSync(dir).forEach(file => {
        if (file.endsWith('.hbs')) {
          const partialName = path.basename(file, '.hbs');
          const partialContent = fs.readFileSync(path.join(dir, file), 'utf8');
          hbs.handlebars.registerPartial(partialName, partialContent);
        }
      });
    }
  };
}

const registerAllPartialsFromFile = async (baseURL, req, filePrefix) => {

  const filePath = req.originalUrl.split(baseURL).pop();

  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "home", "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "api-landing", "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "apis", "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "docs", "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "mcp", "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "mcp-landing", "partials"), req);
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "subscriptions", "partials"), req);
  /* Explicit, like every entry above, because the URL-derived block at the end of this
     function cannot reach it: in production mode filePrefix is './src/defaultContent' with
     no trailing slash, so its `filePrefix + "pages"` concatenation resolves to
     'src/defaultContentpages/...' and the existsSync guard is never satisfied. */
  await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "billing", "partials"), req);
  if (fs.existsSync(path.join(process.cwd(), filePrefix, "pages", "api-subscriptions", "partials"))) {
    await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "api-subscriptions", "partials"), req);
  }
  if (fs.existsSync(path.join(process.cwd(), filePrefix, "pages", "api-platform-keys", "partials"))) {
    await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix, "pages", "api-platform-keys", "partials"), req);
  }

  if (fs.existsSync(path.join(process.cwd(), filePrefix + "pages", filePath, "partials"))) {
    await registerPartialsFromFile(baseURL, path.join(process.cwd(), filePrefix + "pages", filePath, "partials"), req);
  }
}

const registerPartialsFromAPI = async (req) => {

  const orgName = req.params.orgName;
  const viewName = req.params.viewName;
  const orgID = await adminDao.getOrgId(orgName);

  let partials = await adminDao.getOrgContent({
    orgId: orgID,
    fileType: 'partial',
    viewName: viewName
  });
  let partialObject = {};
  partials.forEach(file => {
    let fileName = file.FILE_NAME.split(".")[0];
    let content = file.FILE_CONTENT.toString(constants.CHARSET_UTF8);
    partialObject[fileName] = content;
  });
  Object.keys(partialObject).forEach((partialName) => {
    if (constants.CUSTOMIZABLE_FILES.includes(partialName)) {
      hbs.handlebars.registerPartial(partialName, storedPartial(partialName, partialObject[partialName], { orgID, viewName }));
    }
  });
};

// Where the default version of a stored page partial is.
const DEFAULT_PARTIAL_DIRS = ['partials', 'pages/home/partials', 'pages/api-landing/partials', 'pages/apis/partials'];

/*
 * A stored theme partial, as a function that renders it. The default partial is shown when
 * the stored one cannot be rendered.
 */
function storedPartial(name, source, details) {
  return (context) => {
    try {
      return renderStoredTemplate(source, context);
    } catch (error) {
      logger.warn('Stored theme partial could not be rendered, using the default one', {
        ...details, partial: name, error: error.message
      });
      const file = DEFAULT_PARTIAL_DIRS
        .map((dir) => path.join(process.cwd(), 'src/defaultContent', dir, name + '.hbs'))
        .find((candidate) => fs.existsSync(candidate));
      return file ? hbs.handlebars.compile(fs.readFileSync(file, constants.CHARSET_UTF8))(context) : '';
    }
  };
}

/*
 * Renders the API's own landing page HTML (`api-content.hbs`), if it has one, and
 * leaves the result on `req.apiLandingContentHtml` for the controller to render as
 * the `api-content` partial.
 *
 * The HTML is cleaned up after the template is rendered. It is kept on the request rather than
 * registered as a global partial: the partial registry is shared by every request
 * and organization, so a concurrent request could otherwise render this API's
 * content, or have its own content rendered here.
 */
async function registerAPILandingContent(req, orgID) {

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
  if (additionalAPIContentResponse !== null) {
    const additionalAPIContent = additionalAPIContentResponse.API_FILE.toString("utf8");
    try {
      req.apiLandingContentHtml = sanitizeLandingHTML(renderStoredTemplate(additionalAPIContent, {
        apiContent: markdownHtml,
        apiMetadata: metaData
      }));
    } catch (error) {
      logger.warn('API landing content could not be rendered', { orgID, apiID, error: error.message });
      req.apiLandingContentHtml = "";
    }
  }

}

/*
 * Renders the API document named in the URL and leaves the HTML on `req.apiDocHtml` for the
 * controller to show as the `api-doc` partial, so text such as {{token}} in a document
 * shows as written.
 */
async function registerDocsPageContent(req, orgID) {

  const { apiHandle, docType, docName } = req.params;
  const apiID = await apiDao.getAPIId(orgID, apiHandle);
  const docContentResponse = await apiDao.getAPIDocByName(constants.DOC_TYPES.DOC_ID + docType, docName + ".md", orgID, apiID);
  if (docContentResponse === null) {
    throw new Error('API document not found');
  }
  const markdownContent = docContentResponse.API_FILE.toString("utf8");
  const template = fs.readFileSync(path.join(process.cwd(), 'src/defaultContent/pages/docs/partials/api-doc.hbs'), constants.CHARSET_UTF8);
  req.apiDocHtml = hbs.handlebars.compile(template)({
    apiMD: markdownContent ? renderMarkdown(markdownContent) : ""
  });
}

async function registerPartialsFromFile(baseURL, dir, req) {
  const filenames = fs.readdirSync(dir);

  for (const filename of filenames) {
    if (filename.endsWith(".hbs")) {
      let name = filename.split(".hbs")[0];
      const template = fs.readFileSync(path.join(dir, filename), constants.CHARSET_UTF8);
      if (constants.CUSTOMIZABLE_FILES.includes(name)) {
        const orgID = await adminDao.getOrgId(req.params.orgName);
        const content = await adminDao.getOrgContent({ orgId: orgID, fileType: 'partial', viewName: req.params.viewName, fileName: name + '.hbs' });
        if (!(content)) {
          hbs.handlebars.registerPartial(name, template);
        }
      } else {
        hbs.handlebars.registerPartial(name, template);
      }
    }
  }
}

module.exports = registerPartials;

