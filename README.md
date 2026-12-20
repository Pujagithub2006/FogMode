# Fog Mode

Fog Mode is a small, responsive MVP for someone taking two trains home. Enter both legs, allow for the time you need to change platforms, then assess a manual/demo update to see whether a delay may put the connection at risk. It can show a manually entered next service as a backup option.

**This is a demo, not a live rail-data integration or a guarantee of a connection.** Train updates are entered by the user. Always check station announcements, the operator, and train staff. Missing or older-than-10-minute updates are never described as safe.

## Run locally

Requires Node.js 20+ for the local demo/tests. The AWS Lambda backend targets Node.js 22.

1. From this folder, run `npm test`.
2. Serve the folder over HTTP, for example `npx serve .` or `python -m http.server 8000`.
3. Open the printed local URL. Click **Load a demo trip**, then **Assess connection**. Try “More than 10 minutes old” and “No recent update” to see cautious outcomes. The browser stores the entered trip locally.

The demo button loads a short connection and a 15-minute reported delay. You can edit all times and delay values manually.

## AWS backend

The SAM template provisions:

- API Gateway HTTP API and Lambda routes to create/read trips, submit manual train updates, and list delivered alerts per trip.
- DynamoDB on-demand storage with encryption at rest: a trips table and an alerts table (30-day TTL).
- An EventBridge schedule that invokes a Lambda every five minutes to reassess trips with updates.
- An SNS topic for at-risk connection alerts. A second Lambda subscribed to the topic writes each delivered alert to the alerts table; the web app polls `GET /trips/{id}/alerts` and confirms delivery in the UI. Subscribe a confirmed email or SMS endpoint to the topic after deployment for push notifications.

### Prerequisites and deploy

You need an AWS account and a configured AWS CLI identity with permissions to create CloudFormation/SAM stacks, Lambda functions/roles, API Gateway, DynamoDB, EventBridge rules, and SNS topics/subscriptions. AWS Console sign-in alone does not configure local CLI credentials. Install AWS CLI v2 and AWS SAM CLI, then configure an AWS profile (for example with `aws configure sso`) and select the intended region. Do not put credentials in this project.

```powershell
sam validate --lint
sam build
sam deploy --guided
```

Accept or provide a stack name and region when prompted. Keep the stack private to the intended AWS account. After deployment, copy the `ApiUrl` output into **Connect an AWS demo backend** in the app. A trip is saved to DynamoDB when submitted, and manual updates are sent to the API for assessment. When an update is assessed as at risk, the API publishes to the SNS topic; the alert-store Lambda records it in DynamoDB, the app polls and confirms "SNS alert delivered", and any subscribed email/SMS endpoint receives the push notification. Standard AWS service, messaging, and data-transfer charges may apply.

The API is intentionally a hackathon demo: it has permissive browser CORS, no user authentication, and accepts only manually entered updates. Do not use it for sensitive or production trip data; add authentication, scoped access, retention limits, and abuse protection before public use. Scheduled scans are suitable only for a small demo table.

## Risk behavior

- **At risk:** reported delay leaves less time than the configured platform-transfer buffer. When that update is stale, the explanation says newer information could change the outlook. The backend records an alert key to suppress repeat notifications for the same submitted update.
- **Watch:** a fresh update leaves 10 minutes or less beyond the transfer buffer.
- **Looks workable:** a fresh update leaves more than 10 minutes beyond the buffer; this is not a guarantee.
- **Uncertain / unknown:** updates older than 10 minutes, missing updates, invalid schedules, or timestamps that appear to be in the future are not called safe.

The next-service option is user-entered and informational; availability and departure times must be confirmed with the operator.
