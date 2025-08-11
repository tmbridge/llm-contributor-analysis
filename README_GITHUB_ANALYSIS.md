# Enhanced GitHub Contributor Analysis

A comprehensive tool for analyzing GitHub repository contributors with advanced productivity metrics and per-day averages.

## Features

This tool has been refactored to focus purely on GitHub analysis, removing all JIRA dependencies. It now provides enhanced metrics including:

### Core Metrics
- **Commits**: Total commits by each contributor
- **Pull Requests Created**: Number of PRs opened by each contributor
- **Pull Requests Merged**: Number of PRs successfully merged
- **Code Reviews**: Number of PR reviews conducted
- **Comments**: PR comments and review comments combined
- **Active Days**: Unique days with GitHub activity

### Enhanced Productivity Metrics
- **Lines of Code Changed**: Total additions and deletions (framework ready)
- **Average PRs per Active Day**: PR creation rate normalized by activity
- **Average Commits per Active Day**: Commit frequency on active days
- **Average Lines of Code per Active Day**: Code output normalized by activity
- **Average Reviews per Active Day**: Review participation rate
- **Average Comments per Active Day**: Discussion engagement rate
- **Average Merges per Active Day**: Delivery completion rate

### Additional Metrics Suggestions

Based on contributor analysis best practices, here are additional metrics that would be valuable:

#### **Code Quality & Review Metrics**
- **Review Response Time**: Average time to respond to review requests
- **Review Depth**: Average comments per review
- **Self-Review Rate**: Percentage of own PRs reviewed before submission
- **Bug Fix Ratio**: Ratio of bug fixes to feature work
- **Code Churn Rate**: Lines changed vs. lines that remain stable

#### **Collaboration & Communication**
- **Cross-Team PR Reviews**: Reviews outside immediate team
- **Mentoring Activity**: Reviews on junior developer PRs
- **Documentation Contributions**: Commits to docs, README, wikis
- **Issue Participation**: Comments and resolution on GitHub issues

#### **Delivery & Impact Metrics**
- **PR Size Distribution**: Small, medium, large PR breakdown
- **Time to Merge**: Average time from PR creation to merge
- **Revert Rate**: Percentage of commits/PRs that get reverted
- **Feature vs. Bug vs. Refactor Ratio**: Work type classification
- **Dependency Updates**: Contributions to dependency management

#### **Advanced Analytics**
- **Code Ownership**: Files/modules primarily maintained
- **Technology Stack Expertise**: Language/framework contributions
- **Peak Activity Hours**: When contributors are most active
- **Consistency Score**: Regularity of contributions over time
- **Velocity Trends**: Productivity changes over time periods

## Setup

1. **Clone and Install**
   ```bash
   cd demo1
   npm install
   ```

2. **Configure Environment**
   ```bash
   cp env.example .env
   # Edit .env with your GitHub token and repository details
   ```

3. **Set Required Environment Variables**
   ```bash
   GITHUB_PERSONAL_ACCESS_TOKEN=your_token_here
   GITHUB_REPO_OWNER=your_org_or_username
   GITHUB_REPO_NAME=your_repo_name
   ```

## Usage

### Basic Analysis
```bash
npm start
# or
node github_contributor_analysis.js
```

### Test Mode (Limited Data)
```bash
npm start -- --test
# or
node github_contributor_analysis.js --test
```

### Debug Mode
```bash
npm start -- --debug
# or
node github_contributor_analysis.js --debug
```

## Output

The tool generates:

1. **Console Report**: Formatted table with key metrics
2. **JSON Report**: Detailed data in `github_contributor_analysis_report.json`

### Sample Console Output
```
📊 ENHANCED GITHUB CONTRIBUTOR ANALYSIS REPORT
============================================================================
Username          Active  PRs   Merged  Reviews Comments Commits Avg PR/day Avg Rev/day First Action
============================================================================
john.doe          45      23    20      35      89       156     0.51       0.78        2023-01-15
jane.smith        38      18    16      42      76       134     0.47       1.11        2023-02-01
...
```

## Configuration Options

### Environment Variables
- `GITHUB_PERSONAL_ACCESS_TOKEN`: Required GitHub API token
- `GITHUB_REPO_OWNER`: Repository owner/organization
- `GITHUB_REPO_NAME`: Repository name
- `GITHUB_API_BASE`: API base URL (default: https://api.github.com)
- `DEBUG`: Enable debug logging (default: false)

### Command Line Options
- `--test` or `-t`: Test mode with limited data
- `--debug` or `-d`: Enable debug output

## Implementation Notes

### Lines of Code Tracking
The current implementation includes the framework for tracking lines of code changes but requires additional development for accurate per-contributor attribution. The GitHub API provides file-level changes per PR, but attributing specific lines to contributors requires analyzing individual commits within PRs.

### Rate Limiting
The tool includes built-in rate limiting (100ms delays) to respect GitHub API limits. For large repositories, consider using a GitHub App token for higher rate limits.

### Data Accuracy
- Analysis covers the last 12 months of activity
- Active days are calculated as unique calendar days with any GitHub activity
- Merged PRs are counted when `merged_at` timestamp exists
- All timestamps use GitHub's UTC timestamps

## Migration from JIRA Version

This refactored version removes all JIRA dependencies and focuses purely on GitHub metrics. Key changes:

1. **Removed**: All Atlassian/JIRA API calls and dependencies
2. **Removed**: Cycle time calculations and ticket analysis
3. **Added**: Enhanced GitHub-specific metrics
4. **Added**: Per-active-day averages for better productivity insights
5. **Simplified**: Environment configuration and dependencies

## Future Enhancements

To implement the suggested additional metrics:

1. **Implement commit-level LoC analysis** for accurate per-contributor code metrics
2. **Add GitHub Issues API integration** for issue participation metrics
3. **Implement PR size categorization** and timing analysis
4. **Add code ownership analysis** using git blame data
5. **Create trend analysis** for productivity changes over time
6. **Add team and cross-team collaboration metrics**

## Contributing

This tool is designed to be easily extensible. To add new metrics:

1. Update the contributor data structure in `initializeContributor()`
2. Add data collection in the appropriate analysis method
3. Update the report generation in `generateReport()`
4. Add corresponding fields to the JSON output structure

The modular design makes it straightforward to add new GitHub API endpoints and metrics as needed.