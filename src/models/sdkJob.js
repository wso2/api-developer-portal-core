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

const { DataTypes } = require('sequelize');
const sequelize = require('../db/sequelize');

const SDKJob = sequelize.define('DP_SDK_JOB', {
    JOB_ID: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false,
    },
    ORG_ID: {
        type: DataTypes.STRING,
        allowNull: false,
    },
    APP_ID: {
        type: DataTypes.STRING,
        allowNull: false,
    },
    JOB_STATUS: {
        type: DataTypes.ENUM('PENDING', 'MERGING', 'SDK_GENERATION', 'APP_CODE_GENERATION', 'COMPLETED', 'FAILED', 'CANCELED'),
        allowNull: false,
        defaultValue: 'PENDING'
    },
    PROGRESS: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        validate: {
            min: 0,
            max: 100
        }
    },
    CURRENT_STEP: {
        type: DataTypes.STRING,
        allowNull: true
    },
    ERROR_MESSAGE: {
        type: DataTypes.STRING,
        allowNull: true
    }
}, {
    timestamps: true,
    tableName: 'DP_SDK_JOB',
    createdAt: 'CREATED_AT',
    updatedAt: 'UPDATED_AT'
});

module.exports = SDKJob;
