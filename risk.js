(function (root) {
  "use strict";

  function assessConnection(input, now) {
    const currentTime = now instanceof Date ? now.getTime() : Date.now();
    const arrival = Date.parse(input.firstArrivalAt);
    const departure = Date.parse(input.connectionDepartureAt);
    const buffer = Number(input.transferBufferMinutes);
    const update = input.update;

    if (!Number.isFinite(arrival) || !Number.isFinite(departure) ||
        departure <= arrival || !Number.isFinite(buffer) || buffer < 0) {
      return {
        status: "unknown",
        title: "We need to check your journey details",
        explanation: "Add a valid arrival, departure and platform-change buffer before assessing the connection."
      };
    }

    if (!update || !Number.isFinite(Number(update.delayMinutes)) ||
        Number(update.delayMinutes) < 0 || !Number.isFinite(Date.parse(update.observedAt))) {
      return {
        status: "unknown",
        title: "No recent train update",
        explanation: "Without a recent delay update, we can’t tell whether the connection is safe. Check station announcements or train staff."
      };
    }

    const updateTime = Date.parse(update.observedAt);
    const ageMinutes = (currentTime - updateTime) / 60000;
    if (ageMinutes < -1) {
      return {
        status: "unknown",
        title: "Update time looks unusual",
        explanation: "The update appears to be from the future, so we can’t rely on it. Check the latest station information."
      };
    }

    const delayMinutes = Number(update.delayMinutes);
    const scheduledConnectionMinutes = (departure - arrival) / 60000;
    const usableMinutes = Math.floor(scheduledConnectionMinutes - buffer - delayMinutes);
    const stale = ageMinutes > 10;

    if (usableMinutes < 0) {
      return {
        status: "risk",
        title: "Your connection may be at risk",
        explanation: `The reported ${delayMinutes}-minute delay leaves less time than your ${buffer}-minute platform-change buffer.${stale ? ` This update is about ${Math.floor(ageMinutes)} minutes old, so newer information could change the outlook.` : ""}`,
        usableMinutes,
        delayMinutes,
        ageMinutes: Math.floor(ageMinutes)
      };
    }
    if (stale) {
      return {
        status: "uncertain",
        title: "This update may be out of date",
        explanation: `The update is about ${Math.floor(ageMinutes)} minutes old. You appear to have ${usableMinutes} minutes beyond your transfer buffer based on it, but a newer delay could change that.`,
        usableMinutes,
        delayMinutes,
        ageMinutes: Math.floor(ageMinutes)
      };
    }
    if (usableMinutes <= 10) {
      return {
        status: "watch",
        title: "Keep an eye on this connection",
        explanation: `You may have only ${usableMinutes} minutes beyond your transfer buffer. A small additional delay could put the change at risk.`,
        usableMinutes,
        delayMinutes,
        ageMinutes: Math.max(0, Math.floor(ageMinutes))
      };
    }
    return {
      status: "safe",
      title: "The connection looks workable",
      explanation: `Based on the latest update, you have about ${usableMinutes} minutes beyond your ${buffer}-minute platform-change buffer. Keep checking for changes.`,
      usableMinutes,
      delayMinutes,
      ageMinutes: Math.max(0, Math.floor(ageMinutes))
    };
  }

  const api = { assessConnection };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FogModeRisk = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
