#!/usr/bin/env node

// Load environment variables from .env file
require('dotenv').config();

const https = require('https');

// Configuration
const ATLASSIAN_TOKEN = process.env.ATLASSIAN_TOKEN;

console.log('🔍 Testing different Cloud ID formats...');
console.log(`Token: ${ATLASSIAN_TOKEN ? 'Set' : 'Not set'}`);

if (!ATLASSIAN_TOKEN) {
    console.error('❌ Atlassian token not configured');
    process.exit(1);
}

// Possible Cloud ID formats to test
const possibleCloudIds = [
    'newellbrands',
    'newellbrands.atlassian.net',
    'newellbrands-atlassian-net',
    'newellbrands_atlassian_net'
];

async function testCloudId(cloudId) {
    const url = `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/myself`;
    
    return new Promise((resolve, reject) => {
        const options = {
            headers: {
                'Authorization': `Bearer ${ATLASSIAN_TOKEN}`,
                'Accept': 'application/json'
            }
        };

        console.log(`\n🔍 Testing Cloud ID: ${cloudId}`);
        console.log(`URL: ${url}`);

        https.get(url, options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    console.log(`✅ Response status: ${res.statusCode}`);
                    
                    if (res.statusCode === 200) {
                        const jsonData = JSON.parse(data);
                        console.log(`✅ SUCCESS! Cloud ID "${cloudId}" is correct`);
                        console.log(`   User: ${jsonData.displayName} (${jsonData.emailAddress})`);
                        console.log(`   Account ID: ${jsonData.accountId}`);
                        resolve({ success: true, cloudId, data: jsonData });
                    } else {
                        console.log(`❌ Failed with status ${res.statusCode}`);
                        if (res.statusCode === 404) {
                            console.log('   This Cloud ID format is not correct');
                        }
                        resolve({ success: false, cloudId, statusCode: res.statusCode });
                    }
                } catch (e) {
                    console.log(`❌ Error parsing response: ${e.message}`);
                    resolve({ success: false, cloudId, error: e.message });
                }
            });
        }).on('error', (error) => {
            console.log(`❌ Request failed: ${error.message}`);
            resolve({ success: false, cloudId, error: error.message });
        });
    });
}

async function findCorrectCloudId() {
    console.log('Testing different Cloud ID formats...\n');
    
    for (const cloudId of possibleCloudIds) {
        const result = await testCloudId(cloudId);
        if (result.success) {
            console.log(`\n🎉 FOUND CORRECT CLOUD ID: ${cloudId}`);
            console.log('Update your .env file with:');
            console.log(`ATLASSIAN_CLOUD_ID=${cloudId}`);
            return cloudId;
        }
    }
    
    console.log('\n❌ None of the tested Cloud ID formats worked');
    console.log('You may need to:');
    console.log('1. Check your Atlassian admin settings');
    console.log('2. Contact your Atlassian administrator');
    console.log('3. Look for the Cloud ID in your Atlassian instance settings');
    
    return null;
}

// Run the test
findCorrectCloudId()
    .then((cloudId) => {
        if (cloudId) {
            console.log(`\n✅ Use Cloud ID: ${cloudId}`);
        }
    })
    .catch((error) => {
        console.error('\n❌ Test failed:', error.message);
        process.exit(1);
    }); 