// Change this if your backend runs on a different host/port.
const API_BASE = "http://localhost:5000";
const REFRESH_INTERVAL_MS = 30_000;
const el = (id) => document.getElementById(id);
const svgNamespace = "http://www.w3.org/2000/svg";
let currentStatusData = null;
let currentHistoryData = [];
let currentNotificationData = null;
let selectedRangeHours = 1;

function formatTime(value, options = {}) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleString([], options);
}

function setConnectionStatus(ok) {
  const banner = el("connection-status");
  banner.classList.toggle("visible", !ok);
  banner.classList.toggle("offline", !ok);
  el("system-status-label").textContent = ok ? "System Online" : "API Offline";
  el("system-status-dot").classList.toggle("offline", !ok);
  el("connection-label").textContent = ok
    ? "Connected to monitoring backend"
    : "Backend unreachable. Check that the API is running at http://localhost:5000.";
}

function setBadge(target, label, tone) {
  target.textContent = label;
  target.className = `status-badge badge-${tone}`;
}

function stateTone(state) {
  if (state === "OK" || state === "running") return "green";
  if (state === "ALARM" || state === "stopped" || state === "terminated") return "red";
  if (state === "INSUFFICIENT_DATA" || state === "pending") return "amber";
  return "neutral";
}

async function fetchJson(path) {
  const response = await fetch(`${API_BASE}${path}`);
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json();
}

function renderCpuChart(points, threshold, rangeHours = 1) {
  const svg = el("cpu-chart");
  const emptyMessage = el("chart-empty");
  svg.replaceChildren();
  svg.setAttribute("aria-label", `CPU utilization for the last ${rangeHours} hour${rangeHours === 1 ? "" : "s"}`);

  const width = 720;
  const height = 280;
  const left = 50;
  const right = 704;
  const top = 16;
  const bottom = 239;
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  const now = Date.now();
  const rangeMs = rangeHours * 60 * 60 * 1000;
  const start = now - rangeMs;
  const validPoints = points
    .map((point) => ({ timestamp: new Date(point.timestamp).getTime(), value: Number(point.value) }))
    .filter((point) => Number.isFinite(point.timestamp) && Number.isFinite(point.value));
  const maxValue = Math.max(
    0,
    ...validPoints.map((point) => point.value),
    Number.isFinite(threshold) ? threshold : 0,
  );
  const tickStep = maxValue <= 10 ? 2 : maxValue <= 25 ? 5 : 10;
  const yAxisMax = Math.min(100, Math.max(10, Math.ceil(maxValue / tickStep) * tickStep + tickStep));
  const add = (tag, attributes, text) => {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text) node.textContent = text;
    svg.appendChild(node);
    return node;
  };

  const defs = document.createElementNS(svgNamespace, "defs");
  defs.innerHTML = '<linearGradient id="cpu-gradient" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#3686ed" stop-opacity=".22"/><stop offset="100%" stop-color="#3686ed" stop-opacity="0"/></linearGradient>';
  svg.appendChild(defs);

  for (let index = 0; index <= 4; index += 1) {
    const tick = (yAxisMax * index) / 4;
    const y = bottom - (tick / yAxisMax) * plotHeight;
    add("line", { x1: left, y1: y, x2: right, y2: y, class: "chart-grid-line" });
    add("text", { x: left - 11, y: y + 4, "text-anchor": "end", class: "chart-axis-label" }, `${Number(tick.toFixed(1))}%`);
  }

  for (let index = 0; index <= 4; index += 1) {
    const x = left + (plotWidth * index) / 4;
    const time = new Date(start + (rangeMs * index) / 4);
    add("text", { x, y: bottom + 20, "text-anchor": "middle", class: "chart-axis-label" },
      time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  }

  if (Number.isFinite(threshold)) {
    const y = bottom - (Math.max(0, Math.min(yAxisMax, threshold)) / yAxisMax) * plotHeight;
    add("line", { x1: left, y1: y, x2: right, y2: y, class: "chart-threshold" });
  }

  if (!validPoints.length) {
    emptyMessage.classList.remove("hidden");
    return;
  }

  emptyMessage.classList.add("hidden");
  const coords = validPoints.map((point) => ({
    x: left + Math.max(0, Math.min(1, (point.timestamp - start) / rangeMs)) * plotWidth,
    y: bottom - (Math.max(0, Math.min(yAxisMax, point.value)) / yAxisMax) * plotHeight,
  }));
  if (coords.length > 1) {
    const linePath = coords.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
    add("path", { d: `${linePath} L${coords.at(-1).x} ${bottom} L${coords[0].x} ${bottom} Z`, class: "chart-area" });
    add("path", { d: linePath, class: "chart-path" });
  }
  for (const point of coords) add("circle", { cx: point.x, cy: point.y, r: 4, class: "chart-point" });
}

function renderInsights(points, current, threshold, history) {
  const values = points.map((point) => Number(point.value)).filter(Number.isFinite);
  const currentText = current === null ? "--" : `${current}%`;
  el("cpu-detail-current").textContent = currentText;
  el("cpu-average").textContent = values.length
    ? `${(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)}%`
    : "--";
  el("cpu-maximum").textContent = values.length ? `${Math.max(...values).toFixed(1)}%` : "--";
  el("cpu-minimum").textContent = values.length ? `${Math.min(...values).toFixed(1)}%` : "--";
  el("cpu-peak-value").textContent = values.length ? `${Math.max(...values).toFixed(1)}%` : "--";

  const peakIndex = values.length ? points.findIndex((point) => Number(point.value) === Math.max(...values)) : -1;
  el("cpu-peak-time").textContent = peakIndex >= 0
    ? formatTime(points[peakIndex].timestamp, { hour: "2-digit", minute: "2-digit" })
    : "--";

  if (values.length < 2) {
    el("cpu-trend").textContent = "Waiting";
    el("trend-caption").textContent = "Need more samples to calculate a trend.";
  } else {
    const recentValues = values.slice(-3);
    const difference = recentValues.at(-1) - recentValues[0];
    const trend = Math.abs(difference) < 0.5 ? "Stable" : difference > 0 ? "Increasing" : "Decreasing";
    el("cpu-trend").textContent = `${trend} · ${difference > 0 ? "+" : ""}${difference.toFixed(1)} pp`;
    el("trend-caption").textContent = recentValues.length >= 3
      ? `CPU changed from ${recentValues[0].toFixed(1)}% to ${recentValues.at(-1).toFixed(1)}% in the last 10 minutes.`
      : `Change across the latest ${recentValues.length} available samples.`;
  }

  const aboveCount = threshold === null ? null : values.filter((value) => value >= threshold).length;
  el("above-threshold-time").textContent = aboveCount === null
    ? "Not set"
    : values.length ? `~${aboveCount * 5} min` : "No samples";
  el("above-threshold-note").textContent = threshold === null
    ? "Configure an alarm threshold to estimate this."
    : "Approximation from 5-minute CloudWatch datapoints.";

  renderFrequency(history);
}

function renderFrequency(items) {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const dailyCounts = Array(7).fill(0);
  for (const item of items) {
    if (!/\bALARM\b/i.test(item.summary || "")) continue;
    const eventDate = new Date(item.timestamp);
    if (Number.isNaN(eventDate.getTime())) continue;
    eventDate.setHours(0, 0, 0, 0);
    const daysAgo = Math.floor((todayStart.getTime() - eventDate.getTime()) / 86_400_000);
    if (daysAgo >= 0 && daysAgo < 7) dailyCounts[6 - daysAgo] += 1;
  }
  const todayCount = dailyCounts.at(-1);
  const weekCount = dailyCounts.reduce((sum, count) => sum + count, 0);
  el("alarms-today").textContent = String(todayCount);
  el("alarms-week").textContent = String(weekCount);
  el("top-alarm-count").textContent = String(todayCount);
  el("header-alert-count").textContent = String(todayCount);
  setBadge(el("today-alarm-badge"), todayCount ? "Review" : "Clear", todayCount ? "red" : "green");
  el("week-alarm-note").textContent = `${weekCount} alarm activations in the last 7 days`;
  const bars = el("frequency-bars");
  bars.replaceChildren();
  const scale = Math.max(1, ...dailyCounts);
  for (const [index, count] of dailyCounts.entries()) {
    const bar = document.createElement("i");
    bar.style.height = `${Math.max(3, (count / scale) * 35)}px`;
    bar.classList.toggle("today", index === dailyCounts.length - 1);
    bar.title = `${count} alarm activation${count === 1 ? "" : "s"}`;
    bars.appendChild(bar);
  }
}

function renderIncident(data) {
  const alarmState = String(data.alarmState || "UNKNOWN").toUpperCase();
  const cpu = data.cpu === null ? null : Number(data.cpu);
  const threshold = data.threshold === null ? null : Number(data.threshold);
  el("incident-state").textContent = alarmState;
  el("incident-state").className = `status-badge badge-${stateTone(alarmState)}`;
  el("incident-caption").textContent = data.alarmUpdated
    ? `Alarm state updated ${formatTime(data.alarmUpdated, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
    : "Latest CloudWatch alarm snapshot";
  el("incident-instance").textContent = data.instanceId || "--";
  el("incident-threshold").textContent = threshold === null ? "--" : `${threshold}%`;
  el("incident-cpu").textContent = cpu === null ? "--" : `${cpu}%`;
  el("incident-updated").textContent = formatTime(data.alarmUpdated || data.cpuTimestamp, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function renderPrediction(points, threshold) {
  const svg = el("prediction-chart");
  svg.replaceChildren();
  const left = 16;
  const right = 349;
  const top = 10;
  const bottom = 112;
  const height = bottom - top;
  const now = Date.now();
  const start = now - 30 * 60 * 1000;
  const end = now + 10 * 60 * 1000;
  const add = (tag, attributes) => {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    svg.appendChild(node);
    return node;
  };
  const yFor = (value) => bottom - (Math.max(0, Math.min(100, value)) / 100) * height;
  const xFor = (timestamp) => left + (Math.max(start, Math.min(end, timestamp)) - start) / (end - start) * (right - left);

  for (const value of [0, 50, 100]) {
    const y = yFor(value);
    add("line", { x1: left, y1: y, x2: right, y2: y, class: "prediction-grid-line" });
  }
  if (threshold !== null) {
    add("line", { x1: left, y1: yFor(threshold), x2: right, y2: yFor(threshold), class: "prediction-threshold" });
  }

  const valid = points.map((point) => ({
    timestamp: new Date(point.timestamp).getTime(),
    value: Number(point.value),
  })).filter((point) => Number.isFinite(point.timestamp) && Number.isFinite(point.value));
  const recent = valid.filter((point) => point.timestamp >= start).slice(-7);
  if (!recent.length) {
    el("prediction-copy").textContent = "No recent samples are available for an estimate.";
    return;
  }

  const actualPath = recent.map((point, index) => `${index ? "L" : "M"}${xFor(point.timestamp)} ${yFor(point.value)}`).join(" ");
  add("path", { d: actualPath, class: "prediction-actual" });
  const latest = recent[recent.length - 1];
  add("circle", { cx: xFor(latest.timestamp), cy: yFor(latest.value), r: 3, class: "prediction-point" });

  if (recent.length < 2) {
    el("prediction-copy").textContent = "A second recent datapoint is needed to estimate the next 10 minutes.";
    return;
  }

  const origin = recent[0].timestamp;
  const xs = recent.map((point) => (point.timestamp - origin) / 60_000);
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = recent.reduce((sum, point) => sum + point.value, 0) / recent.length;
  const denominator = xs.reduce((sum, value) => sum + (value - meanX) ** 2, 0);
  const slope = denominator ? xs.reduce((sum, value, index) => sum + (value - meanX) * (recent[index].value - meanY), 0) / denominator : 0;
  const estimate = Math.max(0, Math.min(100, latest.value + slope * ((now + 10 * 60_000 - latest.timestamp) / 60_000)));
  add("path", { d: `M${xFor(latest.timestamp)} ${yFor(latest.value)} L${xFor(end)} ${yFor(estimate)}`, class: "prediction-estimate" });
  el("prediction-copy").textContent = `Recent trend estimates about ${estimate.toFixed(1)}% CPU in 10 minutes.`;
}

function renderStatus(data) {
  currentStatusData = data;
  const cpu = data.cpu == null ? null : Number(data.cpu);
  const points = Array.isArray(data.cpuHistory) ? data.cpuHistory : [];
  const threshold = data.threshold == null ? null : Number(data.threshold);
  const instanceState = String(data.instanceState || "unknown").toLowerCase();
  const alarmState = String(data.alarmState || "UNKNOWN").toUpperCase();

  el("cpu-value").textContent = cpu === null ? "--%" : `${cpu}%`;
  const trendPoints = points.slice(-3);
  if (trendPoints.length >= 3) {
    const change = Number(trendPoints.at(-1).value) - Number(trendPoints[0].value);
    el("cpu-timestamp").textContent = `${change > 0 ? "↑" : change < 0 ? "↓" : "→"} ${Math.abs(change).toFixed(1)} pp (last 10 min)`;
  } else {
    el("cpu-timestamp").textContent = data.cpuTimestamp
      ? `Last sample ${formatTime(data.cpuTimestamp, { hour: "2-digit", minute: "2-digit" })}`
      : "No metric sample yet";
  }
  setBadge(el("cpu-badge"), threshold !== null && cpu !== null && cpu >= threshold ? "Warning" : cpu === null ? "Waiting" : "Normal",
    threshold !== null && cpu !== null && cpu >= threshold ? "amber" : cpu === null ? "neutral" : "green");

  setBadge(el("detail-alarm-state"), alarmState, stateTone(alarmState));
  el("detail-alarm-state").title = data.alarmReason || "Current CloudWatch alarm state";

  const score = cpu === null ? null : Math.max(0, Math.min(100, Math.round(100 - cpu)));
  el("health-score").textContent = score === null ? "--" : String(score);
  setBadge(el("health-badge"), score === null ? "Waiting" : score < 50 ? "Critical" : score < 75 ? "Warning" : "Good",
    score === null ? "neutral" : score < 50 ? "red" : score < 75 ? "amber" : "green");
  el("health-tip-copy").textContent = threshold !== null && cpu !== null && cpu >= threshold
    ? "CPU is above its alarm threshold. Review current instance load."
    : "Monitor CPU and alarm state to catch capacity issues early.";

  const prettyInstanceState = instanceState.replaceAll("_", " ");
  el("instance-state").textContent = prettyInstanceState;
  setBadge(el("instance-badge"), prettyInstanceState, stateTone(instanceState));
  el("instance-id").textContent = data.instanceId || "Instance ID unavailable";
  el("detail-instance-id").textContent = data.instanceId || "--";
  el("detail-region").textContent = data.region || "--";
  el("detail-instance-state").textContent = prettyInstanceState;
  el("detail-instance-state").dataset.state = instanceState;
  el("detail-instance-type").textContent = data.instanceType || "--";
  el("detail-cpu-cores").textContent = data.cpuCores ?? "--";
  el("detail-architecture").textContent = data.architecture || "--";
  el("detail-launch-time").textContent = data.launchTime
    ? formatTime(data.launchTime, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "--";
  el("detail-cpu-time").textContent = data.cpuTimestamp
    ? formatTime(data.cpuTimestamp, { hour: "2-digit", minute: "2-digit", month: "short", day: "numeric" })
    : "No sample yet";
  el("alarm-name").textContent = data.alarmName || "--";
  el("threshold-value").textContent = threshold === null ? "Not configured" : `${threshold}%`;
  el("alarm-metric").textContent = data.alarmMetric || "CPUUtilization";
  el("alarm-period").textContent = data.periodSeconds
    ? `${data.periodSeconds / 60} minute${data.periodSeconds === 60 ? "" : "s"}`
    : "--";

  renderCpuChart(points, threshold, selectedRangeHours);
  el("chart-subtitle").textContent = `Recent CloudWatch samples · last ${selectedRangeHours} hour${selectedRangeHours === 1 ? "" : "s"}`;
  renderInsights(points, cpu, threshold, currentHistoryData);
  renderIncident(data);
  renderPrediction(points, threshold);
}

function renderHistory(items) {
  const list = el("history-list");
  list.replaceChildren();
  currentHistoryData = items;
  const chronological = items.slice().sort((first, second) => new Date(first.timestamp) - new Date(second.timestamp));
  el("alarm-history-count").textContent = `${items.length} loaded`;
  renderFrequency(items);
  if (!items.length) {
    const row = document.createElement("tr");
    const empty = document.createElement("td");
    empty.colSpan = 5;
    empty.className = "empty-row";
    empty.textContent = "No alarm state changes found.";
    row.appendChild(empty);
    list.appendChild(row);
    return;
  }

  for (const [index, item] of items.slice(0, 5).entries()) {
    const summary = String(item.summary || "Alarm state updated");
    const stateMatch = summary.match(/\b(ALARM|OK|INSUFFICIENT_DATA)\b/i);
    const state = stateMatch ? stateMatch[1].toUpperCase() : "Updated";
    const row = document.createElement("tr");
    const time = document.createElement("td");
    time.textContent = formatTime(item.timestamp, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const cpuCell = document.createElement("td");
    const eventTime = new Date(item.timestamp).getTime();
    const nearest = currentStatusData?.cpuHistory?.reduce((best, point) => {
      const difference = Math.abs(new Date(point.timestamp).getTime() - eventTime);
      return !best || difference < best.difference ? { point, difference } : best;
    }, null);
    cpuCell.textContent = nearest && nearest.difference <= 5 * 60_000 ? `${nearest.point.value}%` : "—";
    const badgeCell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = `status-badge table-status badge-${stateTone(state)}`;
    badge.textContent = state;
    badgeCell.appendChild(badge);
    const durationCell = document.createElement("td");
    if (state === "ALARM") {
      const chronologicalIndex = chronological.indexOf(item);
      const recovery = chronological.slice(chronologicalIndex + 1).find((event) => /\bOK\b/i.test(event.summary || ""));
      const endTime = recovery ? new Date(recovery.timestamp).getTime()
        : currentStatusData?.alarmState === "ALARM" ? Date.now() : null;
      if (endTime && Number.isFinite(new Date(item.timestamp).getTime())) {
        const minutes = Math.max(1, Math.round((endTime - new Date(item.timestamp).getTime()) / 60_000));
        durationCell.textContent = `${minutes} min${recovery ? "" : " ongoing"}`;
      } else {
        durationCell.textContent = "—";
      }
    } else {
      durationCell.textContent = "—";
    }
    durationCell.title = "Duration is estimated from the next OK state change when available.";
    const actionCell = document.createElement("td");
    const viewButton = document.createElement("button");
    viewButton.type = "button";
    viewButton.className = "view-button";
    viewButton.dataset.historyIndex = String(index);
    viewButton.textContent = "View";
    actionCell.appendChild(viewButton);
    row.append(time, cpuCell, badgeCell, durationCell, actionCell);
    list.appendChild(row);
  }
}

function renderNotifications(data) {
  currentNotificationData = data;
  const configured = data.delivered !== null && data.delivered !== undefined;
  const delivered = configured ? Number(data.delivered) : null;
  const value = delivered === null || !Number.isFinite(delivered) ? "N/A" : String(Math.round(delivered));
  el("notifications-value").textContent = value;
  el("detail-notifications").textContent = value;
  el("sns-topic-name").textContent = data.topicName || "Not configured";
  el("sns-status").textContent = configured ? "Metric available" : "Not configured";
  el("sns-status-dot").classList.toggle("available", configured);
}

async function refreshAll() {
  const button = el("refresh-button");
  button.disabled = true;
  try {
    const [statusResult, historyResult, notificationsResult] = await Promise.allSettled([
      fetchJson(`/api/status?range=${selectedRangeHours}`),
      fetchJson("/api/history"),
      fetchJson("/api/notifications"),
    ]);

    if (statusResult.status === "fulfilled") {
      renderStatus(statusResult.value);
      setConnectionStatus(true);
    } else {
      console.error("Failed to load EC2 status:", statusResult.reason);
      setConnectionStatus(false);
    }

    if (historyResult.status === "fulfilled") renderHistory(historyResult.value);
    else console.error("Failed to load alarm history:", historyResult.reason);

    if (notificationsResult.status === "fulfilled") renderNotifications(notificationsResult.value);
    else {
      console.error("Failed to load notification metrics:", notificationsResult.reason);
      el("sns-status").textContent = "Unavailable";
    }

    el("last-updated").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } finally {
    button.disabled = false;
  }
}

el("refresh-button").addEventListener("click", refreshAll);
document.querySelectorAll(".range-button").forEach((button) => {
  button.addEventListener("click", () => {
    selectedRangeHours = Number(button.dataset.range);
    document.querySelectorAll(".range-button").forEach((rangeButton) => {
      const active = rangeButton === button;
      rangeButton.classList.toggle("active", active);
      rangeButton.setAttribute("aria-pressed", String(active));
    });
    refreshAll();
  });
});

el("history-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-history-index]");
  if (!button) return;
  const item = currentHistoryData[Number(button.dataset.historyIndex)];
  if (!item) return;
  el("dialog-time").textContent = formatTime(item.timestamp, { dateStyle: "full", timeStyle: "short" });
  el("dialog-summary").textContent = item.summary || "Alarm state updated.";
  el("activity-dialog").showModal();
});

el("activity-dialog").querySelector(".dialog-close").addEventListener("click", () => {
  el("activity-dialog").close();
});

el("download-report").addEventListener("click", () => {
  if (!currentStatusData) return;
  const report = {
    generatedAt: new Date().toISOString(),
    instanceAndAlarm: currentStatusData,
    notifications: currentNotificationData,
    recentAlarmHistory: currentHistoryData,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `cloudwatch-report-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

refreshAll();
setInterval(refreshAll, REFRESH_INTERVAL_MS);
