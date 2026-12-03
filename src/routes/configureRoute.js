const express = require('express');
const router = express.Router();
const settingsController = require('../controllers/settingsController');
const viewConfigureController = require('../controllers/viewConfigureController');
const apiContentController = require('../controllers/apiContentController');
const registerPartials = require('../middlewares/registerPartials');
const { ensureAuthenticated } = require('../middlewares/ensureAuthenticated');
const authController = require('../controllers/authController');
const { requireCsrfForMutatingApi } = require('../middlewares/csrfProtection');
const { checkOrgAccess } = require('../middlewares/orgAccess');
const adminDao = require('../dao/admin');
const util = require('../utils/util');
const constants = require('../utils/constants');

const noFavicon = (req, res, next) => {
    if (req.params.orgName === 'favicon.ico') return res.status(404).send('Not Found');
    next();
};

// Admin of the organization in the path, signed in to that organization.
const isOrgAdmin = async (req) => {
    if (!req.user) {
        return false;
    }
    const decision = await checkOrgAccess({
        req,
        adminOnly: true,
        targetOrgRef: req.params.orgName,
        findOrgsByRef: adminDao.findOrganizationsByAnyRef
    });
    return decision.allowed;
};

const requireAdmin = async (req, res, next) => {
    let allowed;
    try {
        allowed = await isOrgAdmin(req);
    } catch (err) {
        return next(err);
    }
    if (!allowed) {
        const viewName = req.params.viewName || 'default';
        const baseUrl = req.params.viewName
            ? '/' + req.params.orgName + '/views/' + viewName
            : '/' + req.params.orgName;
        const templateContent = {
            errorMessage: "Access Denied",
            baseUrl,
            devportalMode: constants.API_TYPE.DEFAULT,
            profile: util.toTemplateProfile(req.user),
            showApiWorkflowsNav: false,
        };
        const html = util.renderTemplate('../pages/error-page/page.hbs', './src/defaultContent/layout/main.hbs', templateContent, true);
        return res.status(403).send(html);
    }
    next();
};

const requireAdminApi = async (req, res, next) => {
    let allowed;
    try {
        allowed = await isOrgAdmin(req);
    } catch (err) {
        return next(err);
    }
    if (!allowed) {
        return res.status(403).json({ message: 'Forbidden' });
    }
    next();
};

// Org-level settings: Organizations, Views, Labels, IDP, API Provider
router.get('/:orgName/configure', noFavicon,
    authController.handleSilentSSO, registerPartials, ensureAuthenticated, requireAdmin, settingsController.loadOrgSettingsPage);

// View-level settings: LLM Instructions + API Workflows
router.get('/:orgName/views/:viewName/configure', noFavicon,
    authController.handleSilentSSO, registerPartials, ensureAuthenticated, requireAdmin, viewConfigureController.loadViewSettingsPage);

// LLM config CRUD
router.get('/:orgName/views/:viewName/llms-config', noFavicon,
    authController.handleSilentSSO, ensureAuthenticated, requireAdminApi, viewConfigureController.getLlmsConfig);

router.put('/:orgName/views/:viewName/llms-config', noFavicon,
    ensureAuthenticated, requireAdminApi, requireCsrfForMutatingApi, viewConfigureController.saveLlmsConfig);

// llms.txt preview (uses real API data + submitted overrides)
router.post('/:orgName/views/:viewName/llms.txt/preview', noFavicon,
    ensureAuthenticated, requireAdminApi, requireCsrfForMutatingApi, apiContentController.previewLlmsTxt);

module.exports = router;
