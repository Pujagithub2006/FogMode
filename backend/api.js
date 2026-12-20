"use strict";

const { randomUUID } = require("node:crypto");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const {
  DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand
} = require("@aws-sdk/lib-dynamodb");
const { SNSClient, PublishCommand } = require("@aws-sdk/client-sns");
const { assessConnection } = require("../risk");

const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const snsClient = new SNSClient({});
const tableName = process.env.TRIPS_TABLE;
const alertsTableName = process.env.ALERTS_TABLE;
const topicArn = process.env.ALERTS_TOPIC_ARN;

function response(statusCode, body) {
  return {
    statusCode,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
    body: JSON.stringify(body)
  };
}

function getPath(event) {
  return event.rawPath || event.path || "/";
}

function parseBody(event) {
  if (!event.body) return {};
  return JSON.parse(event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body);
}

function validSchedule(body) {
  const arrival = Date.parse(body.firstArrivalAt);
  const departure = Date.parse(body.connectionDepartureAt);
  const buffer = Number(body.transferBufferMinutes);
  return Number.isFinite(arrival) && Number.isFinite(departure) && departure > arrival &&
    Number.isInteger(buffer) && buffer >= 0 && buffer <= 90 &&
    typeof body.firstTrain === "string" && body.firstTrain.trim().length > 0 &&
    typeof body.secondTrain === "string" && body.secondTrain.trim().length > 0;
}

async function assessTrip(trip, update) {
  const risk = assessConnection({
    firstArrivalAt: trip.firstArrivalAt,
    connectionDepartureAt: trip.connectionDepartureAt,
    transferBufferMinutes: trip.transferBufferMinutes,
    update
  });
  if (risk.status === "risk" && topicArn && update) {
    const alertKey = `${update.observedAt}:${update.delayMinutes}`;
    if (trip.lastAlertKey !== alertKey) {
      const next = trip.nextServiceName
        ? ` Possible next service: ${trip.nextServiceName}${trip.nextServiceDepartureAt ? ` at ${trip.nextServiceDepartureAt}` : ""}.`
        : "";
      await snsClient.send(new PublishCommand({
        TopicArn: topicArn,
        Subject: `Fog Mode: connection at risk — ${trip.secondTrain}`.slice(0, 100),
        Message: `${trip.firstTrain} is reported ${update.delayMinutes} minutes late. ${risk.explanation}${next} Confirm the latest information with station staff.`,
        MessageAttributes: {
          tripId: { DataType: "String", StringValue: String(trip.tripId) }
        }
      }));
      trip.lastAlertKey = alertKey;
    }
  }
  trip.lastRisk = risk;
  return risk;
}

exports.handler = async (event) => {
  try {
    const method = event.requestContext && event.requestContext.http
      ? event.requestContext.http.method
      : event.httpMethod;
    const path = getPath(event);

    if (method === "OPTIONS") return response(204, {});
    if (method === "POST" && path === "/trips") {
      const body = parseBody(event);
      if (!validSchedule(body)) return response(400, { message: "Provide train names, a later connection departure, and a transfer buffer from 0 to 90 minutes." });
      const item = {
        ...body,
        tripId: randomUUID(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await documentClient.send(new PutCommand({ TableName: tableName, Item: item }));
      return response(201, { tripId: item.tripId });
    }

    const tripMatch = path.match(/^\/trips\/([^/]+)$/);
    if (method === "GET" && tripMatch) {
      const result = await documentClient.send(new GetCommand({
        TableName: tableName,
        Key: { tripId: decodeURIComponent(tripMatch[1]) }
      }));
      return result.Item ? response(200, result.Item) : response(404, { message: "Trip not found." });
    }

    const updateMatch = path.match(/^\/trips\/([^/]+)\/updates$/);
    if (method === "PUT" && updateMatch) {
      const tripId = decodeURIComponent(updateMatch[1]);
      const result = await documentClient.send(new GetCommand({ TableName: tableName, Key: { tripId } }));
      if (!result.Item) return response(404, { message: "Trip not found." });
      const body = parseBody(event);
      const delayMinutes = Number(body.delayMinutes);
      const observedAt = body.observedAt;
      if (!Number.isInteger(delayMinutes) || delayMinutes < 0 || delayMinutes > 360 ||
          !Number.isFinite(Date.parse(observedAt))) {
        return response(400, { message: "Provide a delay from 0 to 360 minutes and a valid observedAt timestamp." });
      }
      const update = { delayMinutes, observedAt };
      const trip = { ...result.Item, latestUpdate: update, updatedAt: new Date().toISOString() };
      const risk = await assessTrip(trip, update);
      await documentClient.send(new PutCommand({
        TableName: tableName,
        Item: { ...trip, lastRisk: risk }
      }));
      return response(200, { risk });
    }

    const alertsMatch = path.match(/^\/trips\/([^/]+)\/alerts$/);
    if (method === "GET" && alertsMatch) {
      const result = await documentClient.send(new QueryCommand({
        TableName: alertsTableName,
        KeyConditionExpression: "tripId = :tripId",
        ExpressionAttributeValues: { ":tripId": decodeURIComponent(alertsMatch[1]) },
        ScanIndexForward: false,
        Limit: 10
      }));
      return response(200, { alerts: result.Items || [] });
    }

    return response(404, { message: "Route not found." });
  } catch (error) {
    console.error("Fog Mode API request failed", error);
    return response(500, { message: "The request could not be completed. Check the service logs." });
  }
};

exports.evaluateScheduledTrips = async () => {
  let lastKey;
  let assessed = 0;
  do {
    const result = await documentClient.send(new ScanCommand({
      TableName: tableName,
      ExclusiveStartKey: lastKey
    }));
    for (const trip of result.Items || []) {
      if (!trip.latestUpdate) continue;
      const risk = await assessTrip(trip, trip.latestUpdate);
      await documentClient.send(new PutCommand({
        TableName: tableName,
        Item: { ...trip, lastRisk: risk, updatedAt: new Date().toISOString() }
      }));
      assessed += 1;
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return { assessed };
};
