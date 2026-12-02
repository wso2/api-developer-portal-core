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

/* Resolves the records a subscription is built from, for subscribe, change-plan,
   unsubscribe and key generation.

   - the application is one of the user's applications;
   - the plan is one of the plans attached to the API;
   - the plan name and API reference sent to the control plane are read from the plan and
     API records;
   - paid plans are taken through checkout, free plans through the subscribe endpoint.

   The DAOs are passed in, so this module loads without a database and can be tested on
   its own. */

const { CustomError } = require('../utils/errors/customErrors');
const constants = require('../utils/constants');

const isId = (value) => typeof value === 'string' && value.trim() !== '';

/* A plan is paid unless its billing plan is FREE. Matches what checkout accepts, so every
   plan can be taken through exactly one of the two flows. */
function isPaidPolicy(policy) {
    const billingPlan = policy?.BILLING_PLAN;
    return String(billingPlan || 'FREE').toUpperCase() !== 'FREE';
}

/* The id applications are stored under. enforceSecuirty sets req[USER_ID] from the access
   token; session-only requests carry it on req.user. */
function getRequestUserId(req) {
    return req?.[constants.USER_ID] || req?.user?.[constants.USER_ID] || '';
}

/* The control-plane id of an API. The plan cards fall back to the portal id when an API
   has no reference, so this does too. */
function getApiReferenceId(api) {
    return api?.REFERENCE_ID || api?.API_ID;
}

const badRequest = (message, description) => new CustomError(400, message, description);
const notFound = (message, description) => new CustomError(404, message, description);

function createSubscriptionValidator({ adminDao, apiDao }) {

    /* The application must exist in the organization and have been created by the user. */
    async function requireOwnedApplication(orgID, applicationID, userID) {
        if (!isId(applicationID)) {
            throw badRequest('Invalid application', 'A valid application id is required.');
        }
        const application = userID ? await adminDao.getApplication(orgID, applicationID, userID) : null;
        if (!application) {
            throw notFound('Application not found', 'The application does not exist or does not belong to you.');
        }
        return application;
    }

    /* The API must exist in the organization and the plan must be one the API offers. */
    async function requireApiPlan(orgID, apiID, policyID, t) {
        if (!isId(apiID)) {
            throw badRequest('Invalid API', 'A valid API id is required.');
        }
        if (!isId(policyID)) {
            throw badRequest('Invalid subscription plan', 'A valid subscription plan id is required.');
        }
        const api = await adminDao.getAPIById(orgID, apiID, t);
        if (!api) {
            throw notFound('API not found', 'The API does not exist in this organization.');
        }
        const policy = await adminDao.getSubscriptionPolicyById(orgID, policyID, t);
        const offered = policy ? await apiDao.getAPISubscriptionPolicyLink(apiID, policyID, t) : null;
        if (!policy || !offered) {
            throw badRequest('Subscription plan not available', 'This subscription plan is not offered for this API.');
        }
        return { api, policy };
    }

    /* For the subscribe and change-plan endpoints. Paid plans are taken through checkout,
       which activates the subscription once payment succeeds. */
    async function resolveFreeSubscription({ orgID, userID, applicationID, apiID, policyID, t }) {
        const application = await requireOwnedApplication(orgID, applicationID, userID);
        const { api, policy } = await requireApiPlan(orgID, apiID, policyID, t);
        if (isPaidPolicy(policy)) {
            throw badRequest('Payment required', 'This is a paid plan. Subscribe to it through checkout.');
        }
        return {
            application,
            api,
            policy,
            apiReferenceID: getApiReferenceId(api),
            policyName: policy.POLICY_NAME,
        };
    }

    /* The subscription must exist and belong to one of the user's applications. When
       applicationID is given, the subscription must belong to that application. */
    async function requireOwnedSubscription({ orgID, userID, subscriptionID, applicationID, t }) {
        if (!isId(subscriptionID)) {
            throw badRequest('Invalid subscription', 'A valid subscription id is required.');
        }
        const subscription = await adminDao.getSubscription(orgID, subscriptionID, t);
        if (!subscription || (applicationID && subscription.APP_ID !== applicationID)) {
            throw notFound('Subscription not found', 'The subscription does not exist or does not belong to this application.');
        }
        await requireOwnedApplication(orgID, subscription.APP_ID, userID);
        const api = await adminDao.getAPIById(orgID, subscription.API_ID, t);
        return { subscription, api, apiReferenceID: api ? getApiReferenceId(api) : null };
    }

    /* Subscriptions of the user's applications. applicationID narrows the list to one
       application (which must be the user's), apiID to one API. */
    async function listOwnedSubscriptions({ orgID, userID, applicationID, apiID }) {
        let applicationIDs;
        if (applicationID) {
            await requireOwnedApplication(orgID, applicationID, userID);
            applicationIDs = [applicationID];
        } else {
            const applications = userID ? await adminDao.getApplications(orgID, userID) : [];
            applicationIDs = (applications || []).map((application) => application.APP_ID);
        }
        if (applicationIDs.length === 0) {
            return [];
        }
        return await adminDao.getSubscriptionsForApplications(orgID, applicationIDs, apiID || null) || [];
    }

    /* Key generation subscribes the application in the control plane, on the plan of the
       application's active subscription to the API. A paid plan needs an active payment. */
    async function resolveKeyGenerationPlan({ orgID, userID, applicationID, apiID }) {
        await requireOwnedApplication(orgID, applicationID, userID);
        if (!apiID) {
            throw notFound('API not found', 'The API does not exist in this organization.');
        }
        const subscriptions = await adminDao.getAppApiSubscription(orgID, applicationID, apiID) || [];
        const live = subscriptions.find((s) => !s.PAYMENT_STATUS || s.PAYMENT_STATUS === 'ACTIVE');
        if (!live) {
            throw badRequest('Not subscribed', 'Subscribe the application to this API before generating keys.');
        }
        const { policy } = await requireApiPlan(orgID, apiID, live.POLICY_ID);
        if (isPaidPolicy(policy) && live.PAYMENT_STATUS !== 'ACTIVE') {
            throw badRequest('Payment required', 'This is a paid plan. Complete checkout before generating keys.');
        }
        return { subscription: live, policy, policyName: policy.POLICY_NAME };
    }

    return {
        requireOwnedApplication,
        requireApiPlan,
        resolveFreeSubscription,
        requireOwnedSubscription,
        listOwnedSubscriptions,
        resolveKeyGenerationPlan,
    };
}

module.exports = {
    isPaidPolicy,
    getRequestUserId,
    getApiReferenceId,
    createSubscriptionValidator,
};
