#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Configuration
const ATLASSIAN_CLOUD_ID = '2dfaad54-855a-4ca3-9f1f-4317d35de40b';
const ATLASSIAN_TOKEN = process.env.ATLASSIAN_TOKEN;

// Atlassian API base URL
const ATLASSIAN_API_BASE = `https://api.atlassian.com/ex/jira/${ATLASSIAN_CLOUD_ID}/rest/api/3`;

console.log('🔍 Testing Jira project access...');
console.log(`Cloud ID: ${ATLASSIAN_CLOUD_ID}`);
console.log(`Token: ${ATLASSIAN_TOKEN ? '✅ Set (' + ATLASSIAN_TOKEN.substring(0, 10) + '...)' : '❌ Not set'}`);

if (!ATLASSIAN_TOKEN) {
    console.error('❌ Atlassian token not configured');
    process.exit(1);
}

async function testProjects() {
    const url = `${ATLASSIAN_API_BASE}/project`;
    
    return new Promise((resolve, reject) => {
        const options = {
            headers: {
                'Authorization': `Bearer ${ATLASSIAN_TOKEN}`,
                'Accept': 'application/json'
            }
        };

        console.log(`\n🔍 Fetching accessible projects...`);
        console.log(`URL: ${url}`);

        https.get(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    console.log(`✅ Response status: ${res.statusCode}`);
                    const jsonData = JSON.parse(data);
                    
                    if (Array.isArray(jsonData)) {
                        console.log(`\n📋 Found ${jsonData.length} accessible projects:`);
                        jsonData.forEach(project => {
                            console.log(`  ${project.key}: ${project.name} (${project.projectTypeKey})`);
                        });
                        
                        // Look for ODCD project
                        const odcdProject = jsonData.find(p => p.key === 'ODCD');
                        if (odcdProject) {
                            console.log(`\n✅ Found ODCD project: ${odcdProject.name}`);
                        } else {
                            console.log(`\n❌ ODCD project not found in accessible projects`);
                            console.log('Available project keys:', jsonData.map(p => p.key).join(', '));
                        }
                    } else {
                        console.log('❌ Unexpected response format');
                        console.log('Raw response:', data);
                    }
                    
                    resolve(jsonData);
                } catch (e) {
                    console.error('❌ Error parsing response:', e.message);
                    console.log('Raw response:', data);
                    reject(e);
                }
            });
        }).on('error', (error) => {
            console.error('❌ Request failed:', error.message);
            reject(error);
        });
    });
}

// Run the test
testProjects()
    .then(() => {
        console.log('\n✅ Project access test completed');
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }); 