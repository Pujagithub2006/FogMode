"use strict";

const { evaluateScheduledTrips } = require("./api");

exports.handler = async () => {
  return evaluateScheduledTrips();
};
