(function () {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const form = $("#trip-form");
  const tripKey = "fogmode.trip.v1";
  const apiKey = "fogmode.apiUrl.v1";
  let trip = readStored(tripKey);
  let remoteTripId = trip && trip.remoteTripId;

  function readStored(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || "null");
    } catch (error) {
      console.error(`Could not read ${key}`, error);
      return null;
    }
  }

  function localDateValue(date) {
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  }

  function setStatus(element, message, isError) {
    element.textContent = message;
    element.classList.toggle("error-text", Boolean(isError));
  }

  function currentApiUrl() {
    return ($("#api-url").value || "").trim().replace(/\/+$/, "");
  }

  function tripFromForm() {
    const values = new FormData(form);
    return {
      firstTrain: String(values.get("firstTrain")).trim(),
      firstArrivalAt: new Date(values.get("firstArrivalAt")).toISOString(),
      secondTrain: String(values.get("secondTrain")).trim(),
      connectionDepartureAt: new Date(values.get("connectionDepartureAt")).toISOString(),
      transferBufferMinutes: Number(values.get("transferBufferMinutes")),
      nextServiceName: String(values.get("nextServiceName") || "").trim(),
      nextServiceDepartureAt: values.get("nextServiceDepartureAt")
        ? new Date(values.get("nextServiceDepartureAt")).toISOString()
        : ""
    };
  }

  function fillForm(saved) {
    if (!saved) return;
    $("#first-train").value = saved.firstTrain || "";
    $("#first-arrival").value = localDateValue(new Date(saved.firstArrivalAt));
    $("#second-train").value = saved.secondTrain || "";
    $("#connection-departure").value = localDateValue(new Date(saved.connectionDepartureAt));
    $("#transfer-buffer").value = saved.transferBufferMinutes;
    $("#next-service-name").value = saved.nextServiceName || "";
    $("#next-service-departure").value = saved.nextServiceDepartureAt
      ? localDateValue(new Date(saved.nextServiceDepartureAt))
      : "";
  }

  async function sendToApi(path, method, body) {
    const base = currentApiUrl();
    if (!base) return null;
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `AWS API returned ${response.status}`);
    return data;
  }

  function showResult(result, state) {
    const card = $("#result-card");
    card.className = `result-card result-${result.status}`;
    $("#result-title").textContent = result.title;
    $("#result-explanation").textContent = result.explanation;
    $("#result-icon").textContent = ({
      risk: "!", watch: "↗", uncertain: "?", safe: "✓", unknown: "···"
    })[result.status] || "···";

    const detail = result.usableMinutes === undefined
      ? ""
      : `Estimated time beyond transfer buffer: ${result.usableMinutes} minutes.`;
    $("#result-detail").textContent = detail;

    const backup = $("#next-service");
    const nextName = trip && trip.nextServiceName;
    if (result.status === "risk" && nextName) {
      const departure = trip.nextServiceDepartureAt
        ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
          .format(new Date(trip.nextServiceDepartureAt))
        : "";
      backup.innerHTML = `<strong>A possible next service</strong>${escapeHtml(nextName)}${departure ? ` · departs ${escapeHtml(departure)}` : ""}. Confirm availability with the operator.`;
      backup.classList.remove("hidden");
    } else {
      backup.textContent = "";
      backup.classList.add("hidden");
    }
    if (state) setStatus($("#form-message"), state, false);
  }

  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function assess(freshness) {
    if (!trip) {
      setStatus($("#form-message"), "Add your two trains before checking an update.", true);
      return null;
    }
    const freshMode = freshness || $("#update-freshness").value;
    const update = freshMode === "missing" ? null : {
      delayMinutes: Number($("#delay-minutes").value),
      observedAt: freshMode === "stale"
        ? new Date(Date.now() - 15 * 60000).toISOString()
        : new Date().toISOString()
    };
    const result = window.FogModeRisk.assessConnection({
      firstArrivalAt: trip.firstArrivalAt,
      connectionDepartureAt: trip.connectionDepartureAt,
      transferBufferMinutes: trip.transferBufferMinutes,
      update
    });
    showResult(result);
    return { result, update };
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    try {
      trip = tripFromForm();
    } catch (error) {
      setStatus($("#form-message"), "Please enter valid arrival and departure times.", true);
      return;
    }
    if (Date.parse(trip.connectionDepartureAt) <= Date.parse(trip.firstArrivalAt)) {
      setStatus($("#form-message"), "The connecting train must leave after the first train arrives.", true);
      return;
    }
    remoteTripId = null;
    try {
      const saved = await sendToApi("/trips", "POST", trip);
      if (saved) {
        remoteTripId = saved.tripId;
        trip.remoteTripId = remoteTripId;
        setStatus($("#form-message"), "Trip saved locally and to your AWS demo backend.", false);
      } else {
        setStatus($("#form-message"), "Trip saved in this browser. Add an AWS API URL to sync it.", false);
      }
    } catch (error) {
      setStatus($("#form-message"), `Saved in this browser; AWS sync failed: ${error.message}`, true);
    }
    localStorage.setItem(tripKey, JSON.stringify(trip));
    showResult(window.FogModeRisk.assessConnection({
      firstArrivalAt: trip.firstArrivalAt,
      connectionDepartureAt: trip.connectionDepartureAt,
      transferBufferMinutes: trip.transferBufferMinutes,
      update: null
    }));
  });

  async function waitForAlert(tripId, sinceIso, attempts = 8, intervalMs = 3000) {
    const since = Date.parse(sinceIso);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      try {
        const data = await sendToApi(`/trips/${encodeURIComponent(tripId)}/alerts`, "GET");
        const fresh = (data && data.alerts || []).find((alert) =>
          Number.isFinite(Date.parse(alert.sentAt)) && Date.parse(alert.sentAt) >= since - 5000);
        if (fresh) return fresh;
      } catch (error) {
        console.warn("Alert poll failed", error);
      }
    }
    return null;
  }

  $("#check-update").addEventListener("click", async () => {
    const assessment = assess();
    if (!assessment || !assessment.update || !remoteTripId) return;
    try {
      const remote = await sendToApi(`/trips/${encodeURIComponent(remoteTripId)}/updates`, "PUT", assessment.update);
      let message = `AWS backend assessed the update: ${remote.risk.title}`;
      if (remote.risk.status === "risk") {
        const alert = await waitForAlert(remoteTripId, new Date().toISOString());
        message += alert
          ? ` — SNS alert delivered: “${alert.subject || "connection at risk"}”`
          : " — SNS alert published; subscriber delivery may still be pending.";
      }
      setStatus($("#form-message"), message, false);
    } catch (error) {
      setStatus($("#form-message"), `Local assessment shown; AWS update failed: ${error.message}`, true);
    }
  });

  $("#demo-button").addEventListener("click", () => {
    const now = new Date();
    const arrival = new Date(now.getTime() + 10 * 60000);
    const departure = new Date(now.getTime() + 32 * 60000);
    const next = new Date(now.getTime() + 95 * 60000);
    $("#first-train").value = "18:12 Central → Junction";
    $("#first-arrival").value = localDateValue(arrival);
    $("#second-train").value = "19:03 Junction → Riverside";
    $("#connection-departure").value = localDateValue(departure);
    $("#transfer-buffer").value = 10;
    $("#next-service-name").value = "Later service to Riverside";
    $("#next-service-departure").value = localDateValue(next);
    $("#delay-minutes").value = 15;
    $("#update-freshness").value = "fresh";
    setStatus($("#form-message"), "Demo loaded: the 15-minute delay puts this short change at risk.", false);
    form.requestSubmit();
  });

  $("#save-api").addEventListener("click", () => {
    const url = currentApiUrl();
    if (url && !/^https:\/\/[^/]+/.test(url)) {
      setStatus($("#cloud-message"), "Use the HTTPS API URL output by SAM.", true);
      return;
    }
    localStorage.setItem(apiKey, url);
    setStatus($("#cloud-message"), url ? "API URL saved in this browser." : "API URL cleared.", false);
  });

  $("#api-url").value = localStorage.getItem(apiKey) || "";
  fillForm(trip);
  if (trip) {
    const result = window.FogModeRisk.assessConnection({
      firstArrivalAt: trip.firstArrivalAt,
      connectionDepartureAt: trip.connectionDepartureAt,
      transferBufferMinutes: trip.transferBufferMinutes,
      update: null
    });
    showResult(result);
    setStatus($("#form-message"), "Restored your trip from this browser.", false);
  }
})();
