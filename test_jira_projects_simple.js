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

async function getProjects() {
    const url = `${ATLASSIAN_API_BASE}/project`;
    
    return new Promise((resolve, reject) => {
        const options = {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${ATLASSIAN_TOKEN}`,
                'Accept': 'application/json'
            }
        };

        console.log(`\n🔍 Fetching accessible projects...`);
        console.log(`URL: ${url}`);

        const req = https.request(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    console.log(`✅ Response status: ${res.statusCode}`);
                    const jsonData = JSON.parse(data);
                    
                    if (jsonData && Array.isArray(jsonData)) {
                        console.log(`\n📋 Found ${jsonData.length} accessible projects:`);
                        console.log('');
                        
                        jsonData.forEach(project => {
                            console.log(`  ${project.key}: ${project.name} (${project.projectTypeKey})`);
                        });
                        
                        // Check for ODCD specifically
                        const odcdProject = jsonData.find(p => 
                            p.key.toLowerCase() === 'odcd' || 
                            p.name.toLowerCase().includes('odcd') ||
                            p.name.toLowerCase().includes('commerce') ||
                            p.name.toLowerCase().includes('ecom')
                        );
                        
                        if (odcdProject) {
                            console.log(`\n✅ Found potential ODCD project: ${odcdProject.key} - ${odcdProject.name}`);
                        } else {
                            console.log(`\n❌ No ODCD project found. Looking for projects with 'commerce' or 'ecom' in name...`);
                            const commerceProjects = jsonData.filter(p => 
                                p.name.toLowerCase().includes('commerce') || 
                                p.name.toLowerCase().includes('ecom') ||
                                p.key.toLowerCase().includes('commerce') ||
                                p.key.toLowerCase().includes('ecom')
                            );
                            
                            if (commerceProjects.length > 0) {
                                console.log(`\n🔍 Found commerce-related projects:`);
                                commerceProjects.forEach(p => {
                                    console.log(`  ${p.key}: ${p.name}`);
                                });
                            }
                        }
                    } else {
                        console.log(`\n❌ Unexpected response format:`);
                        console.log(data);
                    }
                    
                    resolve(jsonData);
                } catch (e) {
                    console.error('❌ Error parsing response:', e.message);
                    console.log('Raw response:', data);
                    reject(e);
                }
            });
        });

        req.on('error', (error) => {
            console.error('❌ Request failed:', error.message);
            reject(error);
        });

        req.end();
    });
}

// Run the test
getProjects()
    .then(() => {
        console.log('\n✅ Project access test completed');
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }); 