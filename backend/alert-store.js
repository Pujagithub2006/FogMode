"use strict";

const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");

const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const tableName = process.env.ALERTS_TABLE;
const retentionSeconds = 30 * 24 * 60 * 60;

exports.handler = async (event) => {
  let stored = 0;
  for (const record of event.Records || []) {
    const sns = record.Sns || {};
    const tripId = sns.MessageAttributes && sns.MessageAttributes.tripId
      ? sns.MessageAttributes.tripId.Value
      : null;
    if (!tripId || !sns.Message) continue;
    const sentAt = sns.Timestamp || new Date().toISOString();
    await documentClient.send(new PutCommand({
      TableName: tableName,
      Item: {
        tripId,
        sentAt,
        message: String(sns.Message).slice(0, 2000),
        subject: String(sns.Subject || "").slice(0, 200),
        expiresAt: Math.floor(Date.parse(sentAt) / 1000) + retentionSeconds
      }
    }));
    stored += 1;
  }
  return { stored };
};
