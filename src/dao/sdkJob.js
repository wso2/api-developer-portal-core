/*
 * Copyright (c) 2025-2026, Choreo Labs LLC. (https://choreolabs.com).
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

const SDKJob = require('../models/sdkJob');
const logger = require('../config/logger');

const createJob = async (jobData) => {
    try {
        const job = await SDKJob.create({
            JOB_ID: jobData.jobId,
            ORG_ID: jobData.orgId,
            APP_ID: jobData.applicationId,
            JOB_STATUS: jobData.jobStatus || 'PENDING',
            PROGRESS: jobData.progress || 0,
            CURRENT_STEP: jobData.currentStep || 'Initializing',
            ERROR_MESSAGE: jobData.errorMessage || null
        });
        return job.toJSON();
    } catch (error) {
        logger.error('Error creating SDK job', { 
            error: error.message, 
            stack: error.stack,
            jobId: jobData.jobId,
            orgId: jobData.orgId,
            applicationId: jobData.applicationId,
            operation: 'createJob'
        });
        throw new Error('Error creating job: ' + error.message);
    }
}

const updateJob = async (jobId, updateData) => {
    try {
        const [affectedRows] = await SDKJob.update({
            JOB_STATUS: updateData.jobStatus,
            PROGRESS: updateData.progress,
            CURRENT_STEP: updateData.currentStep,
            ERROR_MESSAGE: updateData.errorMessage || null
        }, {
            where: { JOB_ID: jobId }
        });
        
        if (affectedRows === 0) {
            throw new Error('Job not found or no changes made');
        }
        
        // Fetch and return the updated job
        const updatedJob = await SDKJob.findByPk(jobId);
        return updatedJob ? updatedJob.toJSON() : null;
    } catch (error) {
        logger.error('Error updating SDK job', { 
            error: error.message, 
            stack: error.stack,
            jobId,
            updateData,
            operation: 'updateJob'
        });
        throw new Error('Error updating job: ' + error.message);
    }
}

const getJobById = async (jobId) => {
    try {
        const job = await SDKJob.findByPk(jobId);
        return job ? job.toJSON() : null;
    } catch (error) {
        logger.error('Error fetching SDK job', { 
            error: error.message, 
            stack: error.stack,
            jobId,
            operation: 'getJobById'
        });
        throw new Error('Error fetching job: ' + error);
    }
}

module.exports = {
    createJob,
    updateJob,
    getJobById
};
