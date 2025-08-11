# Contributor Analysis Tool

A comprehensive Node.js tool to analyze GitHub repository contributors with advanced Jira OAuth2 integration for cycle time calculations and DORA metrics.

## Features

- **Complete Contributor Analysis**: Tracks all users who have had any activity in the repository
- **First Action Date**: Records the earliest activity date for each contributor
- **Comprehensive Metrics**: 
  - Pull Requests created
  - Code reviews performed
  - PR comments and review comments
  - Commit counts
  - Jira ticket associations
- **Advanced Cycle Time Calculation**: Intelligent cycle time calculation using flexible status pattern matching
- **OAuth2 Jira Integration**: Secure browser-based authentication with token persistence
- **Smart Work Categorization**: AI-powered keyword analysis for comprehensive work area classification
- **Enterprise E-commerce Focus**: Specialized categorization for enterprise e-commerce development
- **Detailed Reporting**: Generates both console output and JSON report files
- **Intelligent Caching**: SQLite-based caching to avoid redundant API calls

## Prerequisites

- Node.js 14.0.0 or higher
- GitHub Personal Access Token with repository access
- Atlassian App with OAuth2 configuration (for Jira integration)

## Configuration

### Environment Variables

Create a `.env` file in the project root:

```bash
# Required
GITHUB_PERSONAL_ACCESS_TOKEN="your-github-token"
GITHUB_ENTERPRISE_HOST="NewellBrands"

# Required for Jira OAuth2 Integration
ATLASSIAN_CLIENT_ID="your-atlassian-app-client-id"
ATLASSIAN_CLIENT_SECRET="your-atlassian-app-client-secret"
```

### Atlassian App Setup

1. Create an Atlassian App at [developer.atlassian.com](https://developer.atlassian.com)
2. Configure OAuth2 settings:
   - **Callback URL**: `http://localhost:3000/callback`
   - **Scopes**: `read:jira-work read:jira-user`
3. Get your `CLIENT_ID` and `CLIENT_SECRET` from the app settings

### Repository Configuration

The script is pre-configured for:
- **Repository**: `NewellBrands/ecom-commercecloud`
- **Jira Project**: `ODCD` tickets
- **Analysis Period**: Last 12 months

These can be modified in `contributor_analysis_oauth2_updated.js` if needed.

## Usage

### Test Mode

For quick testing and development, use the `--test` or `-t` flag to limit the analysis:

- **Commits**: Only analyzes the most recent 100 commits
- **Pull Requests**: Only analyzes the most recent 10 pull requests
- **Faster execution**: Reduces API calls and processing time
- **Same output format**: Generates the same report structure

This is useful for:
- Testing the script configuration
- Quick validation of data extraction
- Development and debugging
- Reducing API rate limit usage

### Quick Start

```bash
# Install dependencies
npm install

# Set up your .env file with credentials
cp env.example .env
# Edit .env with your tokens

# Run the analysis (OAuth2 browser authentication will open)
node contributor_analysis_oauth2_updated.js
```

### Execution Options

```bash
# Full analysis (last year of data)
node contributor_analysis_oauth2_updated.js

# Test mode (limited data for quick testing)
node contributor_analysis_oauth2_updated.js --test

# Debug mode (shows detailed status transitions)
node contributor_analysis_oauth2_updated.js --debug

# Test + Debug (best for troubleshooting)
node contributor_analysis_oauth2_updated.js --test --debug
```

### First Run (OAuth2 Setup)

On your first run:
1. The script will open your browser for Jira authentication
2. Grant permissions to your Atlassian app
3. Tokens will be securely stored for future runs
4. If browser doesn't open, the URL will be displayed in the console

## Output

### Console Output

The tool generates a comprehensive table showing:

```
Username            First Action  PRs  Reviews  Comments  Commits  Tickets  Avg Cycle  Areas
------------------ ------------ ---- -------- --------- -------- -------- ---------- -------------------------
Kkhatter-Deloitte   2024-08-07   82   0        0         293      152      5.7        Frontend/UI, E-commerce Logic
smrdua              2025-07-17   10   0        0         0        5        4.3        Frontend/UI, E-commerce Logic
jamesrnagle         2024-08-20   47   0        0         73       20       2.8        E-commerce Logic, Data/Analytics
manojnewell         2024-09-12   25   0        0         47       23       0.1        E-commerce Logic, Testing/QA
...
```

### JSON Report

A detailed JSON report is saved to `contributor_analysis_oauth2_report.json` containing:

- Summary statistics
- Individual contributor data with cycle times
- Jira ticket associations and work categorization
- OAuth2 authentication status

## Analysis Details

### Data Collection

1. **Commits**: Analyzes all commits from the last year
2. **Pull Requests**: Examines all PRs, comments, and reviews
3. **OAuth2 Jira Integration**: Secure authentication and ticket analysis
4. **Activity Tracking**: Records first and last action dates for each contributor
5. **Intelligent Caching**: SQLite database prevents redundant API calls

### Advanced Cycle Time Calculation

The enhanced cycle time calculation:
1. **Flexible Status Detection**: Recognizes multiple workflow patterns
   - Start: `in dev`, `in progress`, `ready for qa`, `in qa`, `ready for uat`, `in uat`
   - End: `done`, `closed`, `resolved`, `cancelled`, `prod release queue`, `ready for uat`
2. **Chronological Analysis**: Proper ordering of status transitions
3. **Intelligent Matching**: Takes first start → first end after start
4. **Real Workflow Support**: Based on actual JIRA status transitions

### Smart Work Categorization

Advanced keyword-based analysis for enterprise e-commerce:

#### 12 Comprehensive Categories:
- **Frontend/UI**: React, Vue, CSS, HTML, responsive design, user interface
- **Backend/API**: Node.js, Express, REST, GraphQL, microservices, database
- **E-commerce Logic**: Shopping cart, checkout, payment, inventory, catalog
- **DevOps/Infrastructure**: Docker, Kubernetes, CI/CD, AWS, deployment
- **Data/Analytics**: Database, reporting, metrics, tracking, analytics
- **Performance/Optimization**: Performance, speed, optimization, caching
- **Security**: Authentication, authorization, security, encryption, compliance
- **Testing/QA**: Testing, QA, automation, unit tests, integration tests
- **Bug Fixes/Maintenance**: Bug fix, defect, maintenance, hotfix
- **Integration/Third-party**: Integration, third-party, API, webhook
- **Mobile Development**: Mobile, iOS, Android, responsive, app
- **Content Management**: CMS, content, documentation, admin

## API Rate Limits

The tool respects GitHub API rate limits and includes error handling for:
- Rate limit exceeded
- Authentication failures
- Network timeouts
- Invalid responses

## Troubleshooting

### Common Issues

1. **OAuth2 Browser Not Opening**: 
   - Manually copy the authorization URL from console
   - Ensure no firewall blocking localhost:3000
   - Check that your `ATLASSIAN_CLIENT_ID` is correct

2. **Authentication Errors**: 
   - Verify GitHub token has repository access
   - Ensure Atlassian app has correct callback URL
   - Check that `ATLASSIAN_CLIENT_SECRET` is set correctly

3. **Missing Cycle Times (N/A)**:
   - Tickets may not have completed development workflow
   - Use `--debug` flag to see status transitions
   - Check if tickets are still in progress

4. **Rate Limits**: Both GitHub and Jira APIs are rate-limited and handled automatically

5. **Empty or Incomplete Results**: 
   - Verify repository has activity in analysis period
   - Check Jira project key matches your tickets (currently `ODCD`)

### Debug Mode

Use debug mode to troubleshoot issues:

```bash
# See detailed status transitions and API calls
node contributor_analysis_oauth2_updated.js --debug

# Test with limited data and full debugging
node contributor_analysis_oauth2_updated.js --test --debug
```

### Database Issues

If you encounter database errors:

```bash
# Reset the cache database
rm jira_cache.db

# Run the script again (will rebuild cache)
node contributor_analysis_oauth2_updated.js
```

## Customization

### Extending the Analysis

You can extend the tool by:

1. **Adding New Metrics**: Modify the `initializeContributor` method
2. **Custom Ticket Patterns**: Update the `categorizeTicketAreas` method
3. **Additional APIs**: Add new API methods to the class
4. **Different Output Formats**: Modify the `generateReport` method

### Repository-Specific Configuration

For different repositories, update these constants in `contributor_analysis_oauth2_updated.js`:

```javascript
// Repository configuration
const REPO_OWNER = 'NewellBrands';
const REPO_NAME = 'ecom-commercecloud';

// Jira configuration
const JIRA_PROJECT_KEY = 'ODCD';

// Time period
const MONTHS_BACK = 12;
```

### Custom Status Detection

To customize cycle time calculation for your workflow, modify the status detection methods:

```javascript
// Add your workflow's start statuses
isStartStatus(status) {
    const startPatterns = ['your-start-status', 'in progress', ...];
    return startPatterns.some(pattern => status.includes(pattern));
}

// Add your workflow's end statuses  
isEndStatus(status) {
    const endPatterns = ['your-end-status', 'done', ...];
    return endPatterns.some(pattern => status.includes(pattern));
}
```

## License

MIT License - see LICENSE file for details.

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## Support

For issues and questions:
1. Check the troubleshooting section
2. Review the console output for error messages
3. Verify your API tokens and permissions
4. Ensure the repository has recent activity 