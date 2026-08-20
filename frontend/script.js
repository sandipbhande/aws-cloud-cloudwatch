// Change this if your backend runs on a different host/port.
const API_BASE = "http://localhost:5000";

const el = (id) => document.getElementById(id);

function setConnectionStatus(ok) {
  const pill = el("connection-status");
  if (ok) {
    pill.textContent = "Connected";
    pill.className = "pill pill-ok";
  } else {
    pill.textContent = "Backend unreachable";
    pill.className = "pill pill-alarm";
  }
}

function formatTime(isoString) {
  if (!isoString) return "--";
  return new Date(isoString).toLocaleString();
}

async function loadStatus() {
  const res = await fetch(`${API_BASE}/api/status`);
  if (!res.ok) throw new Error(`status ${res.status}`);
  const data = await res.json();

  el("cpu-value").textContent =
    data.cpu === null ? "--%" : `${data.cpu}%`;
  el("cpu-timestamp").textContent = data.cpuTimestamp
    ? `Last sample: ${formatTime(data.cpuTimestamp)}`
    : "No data yet";

  el("instance-state").textContent = data.instanceState;
  el("instance-id").textContent = data.instanceId || "--";

  const alarmEl = el("alarm-state");
  alarmEl.textContent = data.alarmState;
  alarmEl.className =
    "big-text " +
    (data.alarmState === "ALARM"
      ? "state-alarm"
      : data.alarmState === "OK"
      ? "state-ok"
      : "state-warn");

  el("alarm-reason").textContent = data.alarmReason
    ? data.alarmReason
    : `Threshold: ${data.threshold ?? "--"}%`;
}

async function loadHistory() {
  const res = await fetch(`${API_BASE}/api/history`);
  if (!res.ok) throw new Error(`history ${res.status}`);
  const items = await res.json();

  const list = el("history-list");
  list.innerHTML = "";

  if (!items.length) {
    list.innerHTML = '<li class="muted">No alarm state changes yet</li>';
    return;
  }

  for (const item of items) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="history-time">${formatTime(
      item.timestamp
    )}</span>${item.summary}`;
    list.appendChild(li);
  }
}

async function loadNotifications() {
  const res = await fetch(`${API_BASE}/api/notifications`);
  if (!res.ok) throw new Error(`notifications ${res.status}`);
  const data = await res.json();
  el("notifications-value").textContent =
    data.delivered === null ? "N/A" : data.delivered;
}

async function refreshAll() {
  try {
    await Promise.all([loadStatus(), loadHistory(), loadNotifications()]);
    setConnectionStatus(true);
  } catch (err) {
    console.error("Failed to refresh dashboard:", err);
    setConnectionStatus(false);
  }
}

refreshAll();
setInterval(refreshAll, 5000);
