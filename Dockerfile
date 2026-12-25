# Copyright (c) 2025-2026, Choreo Labs LLC. (https://choreolabs.com).
#
# Choreo Labs licenses this file to you under the Apache License,
# Version 2.0 (the "License"); you may not use this file except
# in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

# Node.js 22 (active LTS) on Debian Bookworm, pinned so a rebuild is reproducible.
FROM node:22.23.4-bookworm-slim

# Set a non-interactive frontend to prevent prompts
ENV DEBIAN_FRONTEND=noninteractive 

# Update package lists and install necessary utilities in a single RUN to reduce image layers

RUN apt-get update && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends \
    wget \
    bash \
    coreutils \
    default-jre \
    && rm -rf /var/lib/apt/lists/*

# Verify the installed wget version
RUN wget --version

# The npm bundled with the base image ships tar 6.x, which the image scan flags as
# critical. Upgrading npm replaces its bundled tar with a fixed version.
RUN npm install -g npm@12.2.3 && npm --version

# Set the working directory inside the container
WORKDIR /app

# Copy package.json and package-lock.json first to leverage Docker caching
COPY package*.json ./
COPY openapitools.json ./

# Install dependencies using npm ci for faster, cleaner installations in production
RUN npm ci --only=production --ignore-scripts

RUN npx @openapitools/openapi-generator-cli@2.21.3 version

# Copy the rest of the application files
COPY . .

# Expose the application port
EXPOSE 8080

# Create a non-root user with UID 10001 to satisfy Checkov CKV_CHOREO_1
RUN groupadd -g 10001 appgroup && useradd -m -u 10001 -g appgroup -s /bin/bash appuser

# Explicitly switch to UID 10001 instead of using "appuser"
USER 10001

# Start the Node.js application
CMD ["node", "src/app.js"]
