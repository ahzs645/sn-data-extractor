// State
let tabId = null;
let token = "";
let instance = "";
let currentData = []; // raw result array from last query
let totalCount = 0;
let activeRecord = null;
let activeRecordFrameId = null;
let ticketBundle = null;

// DOM refs
const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const runBtn = document.getElementById("runBtn");
const prevBtn = document.getElementById("prevBtn");
const nextBtn = document.getElementById("nextBtn");
const csvBtn = document.getElementById("csvBtn");
const jsonBtn = document.getElementById("jsonBtn");
const resultsSection = document.getElementById("resultsSection");
const recordCount = document.getElementById("recordCount");
const tableHead = document.getElementById("tableHead");
const tableBody = document.getElementById("tableBody");
const errorBox = document.getElementById("errorBox");
const tableList = document.getElementById("tableList");
const detectBar = document.getElementById("detectBar");
const detectBtn = document.getElementById("detectBtn");
const detectSelect = document.getElementById("detectSelect");
const ticketModeBtn = document.getElementById("ticketModeBtn");
const queryModeBtn = document.getElementById("queryModeBtn");
const ticketMode = document.getElementById("ticketMode");
const queryMode = document.getElementById("queryMode");
const ticketIdentity = document.getElementById("ticketIdentity");
const ticketSource = document.getElementById("ticketSource");
const extractTicketBtn = document.getElementById("extractTicketBtn");
const ticketResults = document.getElementById("ticketResults");
const ticketSummary = document.getElementById("ticketSummary");
const ticketPreview = document.getElementById("ticketPreview");
const ticketJsonBtn = document.getElementById("ticketJsonBtn");
const copyTicketBtn = document.getElementById("copyTicketBtn");
let detectedLists = []; // lists found on the page
let currentUser = null; // { userId, userName, displayName }
let myGroupIds = []; // resolved group sys_ids

// ── Init ──────────────────────────────────────────────────────
chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
  if (!tabs[0]) return showError("No active tab found.");
  tabId = tabs[0].id;

  chrome.tabs.sendMessage(tabId, { method: "getToken" }, function (resp) {
    if (chrome.runtime.lastError || !resp) {
      statusDot.className = "error";
      statusText.textContent = "Not a ServiceNow page";
      return;
    }
    token = resp.token;
    instance = resp.instance;

    if (token) {
      statusDot.className = "connected";
      statusText.textContent = instance.replace("https://", "");
      runBtn.disabled = false;
      loadTableList();
      resolveCurrentUser();
      detectPageLists();
      detectActiveRecord();
    } else {
      statusDot.className = "error";
      statusText.textContent = "No auth token (try refreshing the SN page)";
    }
  });
});

// ── Mode selection ────────────────────────────────────────────
function setMode(mode) {
  const ticketActive = mode === "ticket";
  ticketMode.classList.toggle("hidden", !ticketActive);
  queryMode.classList.toggle("hidden", ticketActive);
  ticketModeBtn.classList.toggle("active", ticketActive);
  queryModeBtn.classList.toggle("active", !ticketActive);
}

ticketModeBtn.addEventListener("click", function () { setMode("ticket"); });
queryModeBtn.addEventListener("click", function () { setMode("query"); });

// ── Active ticket detection and extraction ───────────────────
function detectActiveRecord() {
  chrome.webNavigation.getAllFrames({ tabId: tabId }, function (frames) {
    if (chrome.runtime.lastError || !frames || !frames.length) {
      ticketIdentity.textContent = "No ServiceNow form found on this page.";
      return;
    }

    let pending = frames.length;
    const candidates = [];

    frames.forEach(function (frame) {
      chrome.tabs.sendMessage(
        tabId,
        { method: "detectActiveRecord" },
        { frameId: frame.frameId },
        function (resp) {
          if (!chrome.runtime.lastError && resp && resp.record) {
            candidates.push({ frameId: frame.frameId, record: resp.record });
          }
          pending--;
          if (pending === 0) showActiveRecord(candidates);
        }
      );
    });
  });
}

function showActiveRecord(candidates) {
  if (!candidates.length) {
    ticketIdentity.textContent = "No active ServiceNow record detected.";
    ticketSource.textContent = "Open a record form, then reopen the extension.";
    return;
  }

  const sourceRank = { g_form: 3, workspace_url: 2, classic_url: 1 };
  candidates.sort(function (a, b) {
    return (sourceRank[b.record.source] || 0) - (sourceRank[a.record.source] || 0);
  });

  activeRecord = candidates[0].record;
  activeRecordFrameId = candidates[0].frameId;
  const identity = [activeRecord.number, activeRecord.table].filter(Boolean).join(" · ");
  ticketIdentity.textContent = identity || activeRecord.table;
  ticketSource.textContent = activeRecord.sys_id + " · detected via " + activeRecord.source;
  extractTicketBtn.disabled = false;
  setMode("ticket");
}

extractTicketBtn.addEventListener("click", function () {
  if (!activeRecord || activeRecordFrameId === null) return;
  hideError();
  extractTicketBtn.disabled = true;
  extractTicketBtn.textContent = "Extracting...";

  chrome.tabs.sendMessage(
    tabId,
    { method: "extractActiveTicket", record: activeRecord, token: token },
    { frameId: activeRecordFrameId },
    function (resp) {
      extractTicketBtn.disabled = false;
      extractTicketBtn.textContent = "Extract Ticket";

      if (chrome.runtime.lastError) {
        return showError("Ticket extraction failed: " + chrome.runtime.lastError.message);
      }
      if (!resp || !resp.success) {
        return showError("Ticket extraction failed: " + (resp ? resp.error : "no response"));
      }

      ticketBundle = resp.bundle;
      renderTicketBundle();
    }
  );
});

function renderTicketBundle() {
  if (!ticketBundle) return;
  const counts = [
    ticketBundle.notes.length + " notes",
    ticketBundle.variables.length + " variables",
    ticketBundle.attachments.length + " attachments",
    ticketBundle.references.length + " references",
  ];
  if (ticketBundle.errors.length) counts.push(ticketBundle.errors.length + " section warnings");
  ticketSummary.textContent = counts.join(" · ");
  ticketPreview.textContent = JSON.stringify(ticketBundle, null, 2);
  ticketResults.classList.remove("hidden");
}

ticketJsonBtn.addEventListener("click", function () {
  if (!ticketBundle) return;
  const recordName = ticketBundle.active_record.number ||
    ticketBundle.active_record.table + "-" + ticketBundle.active_record.sys_id;
  const safeName = recordName.replace(/[^a-z0-9._-]+/gi, "-");
  downloadFile(JSON.stringify(ticketBundle, null, 2), safeName + "-extract.json", "application/json");
});

copyTicketBtn.addEventListener("click", function () {
  if (!ticketBundle) return;
  navigator.clipboard.writeText(JSON.stringify(ticketBundle, null, 2)).then(function () {
    copyTicketBtn.textContent = "Copied";
    setTimeout(function () { copyTicketBtn.textContent = "Copy JSON"; }, 1200);
  }).catch(function (error) {
    showError("Could not copy JSON: " + error.message);
  });
});

// ── Load table names for autocomplete ─────────────────────────
function loadTableList() {
  chrome.tabs.sendMessage(tabId, { method: "getTables", token: token }, function (resp) {
    if (resp && resp.success && resp.result) {
      resp.result
        .sort(function (a, b) { return a.name.localeCompare(b.name); })
        .forEach(function (t) {
          const opt = document.createElement("option");
          opt.value = t.name;
          opt.textContent = t.label ? t.name + " – " + t.label : t.name;
          tableList.appendChild(opt);
        });
    }
  });
}

// ── Resolve current user and their groups ─────────────────────
function resolveCurrentUser() {
  chrome.tabs.sendMessage(tabId, { method: "getCurrentUser", token: token }, function (resp) {
    if (chrome.runtime.lastError || !resp || !resp.success) return;
    currentUser = resp;

    // Now resolve their groups
    chrome.tabs.sendMessage(tabId, { method: "getMyGroups", token: token, userName: currentUser.userName }, function (grpResp) {
      if (!chrome.runtime.lastError && grpResp && grpResp.success) {
        myGroupIds = grpResp.groupIds || [];
      }
    });
  });
}

// ── Detect lists on the active page (across all frames) ──────
function detectPageLists() {
  // Get all frames in the tab, send detectList to each, merge results
  chrome.webNavigation.getAllFrames({ tabId: tabId }, function (frames) {
    if (chrome.runtime.lastError || !frames) {
      // Fallback: try sending to the tab without frame targeting
      sendDetectToFrame(undefined);
      return;
    }

    let pending = frames.length;
    let allLists = [];

    frames.forEach(function (frame) {
      chrome.tabs.sendMessage(tabId, { method: "detectList" }, { frameId: frame.frameId }, function (resp) {
        if (!chrome.runtime.lastError && resp && resp.success && resp.lists) {
          allLists = allLists.concat(resp.lists);
        }
        pending--;
        if (pending === 0) {
          showDetectedLists(allLists);
        }
      });
    });
  });
}

function sendDetectToFrame(frameId) {
  var opts = frameId !== undefined ? { frameId: frameId } : undefined;
  chrome.tabs.sendMessage(tabId, { method: "detectList" }, opts, function (resp) {
    if (!chrome.runtime.lastError && resp && resp.success) {
      showDetectedLists(resp.lists || []);
    }
  });
}

function showDetectedLists(lists) {
  // Deduplicate by listId
  var seen = {};
  detectedLists = lists.filter(function (l) {
    var key = l.listId || (l.table + l.query);
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });

  if (detectedLists.length === 0) return;

  detectBar.classList.remove("hidden");

  // Always show dropdown so user can pick, even with 1 list
  detectSelect.classList.remove("hidden");
  detectSelect.innerHTML = '<option value="">-- pick a list (' + detectedLists.length + ' found) --</option>';
  detectedLists.forEach(function (list, idx) {
    const opt = document.createElement("option");
    opt.value = idx;
    const label = list.table + " (" + list.totalRows + " rows)";
    opt.textContent = list.listId ? list.listId + " — " + label : label;
    detectSelect.appendChild(opt);
  });

  // If only one, also label the button clearly
  if (detectedLists.length === 1) {
    detectBtn.textContent = "Use: " + detectedLists[0].table + " (" + detectedLists[0].totalRows + " rows)";
  } else {
    detectBtn.textContent = "Apply Selected";
  }
}

function applyDetectedList(list) {
  document.getElementById("tableName").value = list.table;

  let query = list.query || "";

  // Resolve javascript: expressions that the REST API can't execute
  query = resolveJavascriptExpressions(query);

  document.getElementById("encodedQuery").value = query;

  if (list.columns && list.columns.length > 0) {
    document.getElementById("fields").value = list.columns.join(",");
  }

  // Set limit to total rows if small, or leave at 100
  const total = parseInt(list.totalRows) || 0;
  if (total > 0 && total <= 10000) {
    document.getElementById("limit").value = total;
  }

  document.getElementById("offset").value = "0";
}

function resolveJavascriptExpressions(query) {
  // Replace javascript:getMyGroups() with actual group sys_ids
  if (query.indexOf("javascript:getMyGroups()") !== -1) {
    if (myGroupIds.length > 0) {
      query = query.replace("javascript:getMyGroups()", myGroupIds.join(","));
    } else {
      // Groups not resolved yet — strip the expression and warn
      query = query.replace(/[^=^]*=javascript:getMyGroups\(\)\^?/, "");
      showError("Warning: javascript:getMyGroups() could not be resolved. Your groups haven't loaded yet — try clicking Detect again.");
    }
  }

  // Replace javascript:gs.getUserID() with actual user sys_id
  if (query.indexOf("javascript:gs.getUserID()") !== -1) {
    if (currentUser && currentUser.userId) {
      query = query.replace("javascript:gs.getUserID()", currentUser.userId);
    } else {
      query = query.replace(/[^=^]*=javascript:gs\.getUserID\(\)\^?/, "");
      showError("Warning: javascript:gs.getUserID() could not be resolved.");
    }
  }

  // Generic fallback: warn about any remaining javascript: expressions
  if (query.indexOf("javascript:") !== -1) {
    showError("Warning: Query contains javascript: expressions that the REST API cannot execute. You may need to replace them with actual values.");
  }

  return query;
}

detectBtn.addEventListener("click", function () {
  if (detectedLists.length === 1) {
    applyDetectedList(detectedLists[0]);
  } else if (detectSelect.value !== "") {
    applyDetectedList(detectedLists[parseInt(detectSelect.value)]);
  }
});

detectSelect.addEventListener("change", function () {
  if (detectSelect.value !== "") {
    applyDetectedList(detectedLists[parseInt(detectSelect.value)]);
  }
});

// ── Run Query ─────────────────────────────────────────────────
runBtn.addEventListener("click", function () {
  const table = document.getElementById("tableName").value.trim();
  if (!table) return showError("Table name is required.");
  hideError();
  runQuery();
});

// Allow Enter key to submit
document.getElementById("queryForm").addEventListener("keydown", function (e) {
  if (e.key === "Enter" && !runBtn.disabled) {
    e.preventDefault();
    runBtn.click();
  }
});

function runQuery() {
  const table = document.getElementById("tableName").value.trim();
  const query = document.getElementById("encodedQuery").value.trim();
  const fields = document.getElementById("fields").value.trim();
  const displayValue = document.getElementById("displayValue").value;
  const limit = document.getElementById("limit").value || "100";
  const offset = document.getElementById("offset").value || "0";

  runBtn.disabled = true;
  runBtn.textContent = "Loading...";

  chrome.tabs.sendMessage(
    tabId,
    {
      method: "snQuery",
      table: table,
      query: query,
      fields: fields,
      limit: limit,
      offset: offset,
      displayValue: displayValue,
      token: token,
    },
    function (resp) {
      runBtn.disabled = false;
      runBtn.textContent = "Run Query";

      if (chrome.runtime.lastError) {
        return showError("Message failed: " + chrome.runtime.lastError.message);
      }
      if (!resp || !resp.success) {
        return showError("Query failed: " + (resp ? resp.error : "no response"));
      }

      currentData = resp.result;
      totalCount = resp.totalCount;
      renderResults();
    }
  );
}

// ── Render ─────────────────────────────────────────────────────
function renderResults() {
  if (!currentData || currentData.length === 0) {
    resultsSection.classList.add("hidden");
    return showError("No records found.");
  }

  hideError();
  resultsSection.classList.remove("hidden");

  const limit = parseInt(document.getElementById("limit").value) || 100;
  const offset = parseInt(document.getElementById("offset").value) || 0;

  // Record count
  if (totalCount !== null) {
    recordCount.textContent =
      "Showing " + (offset + 1) + "–" + (offset + currentData.length) + " of " + totalCount;
  } else {
    recordCount.textContent = currentData.length + " records returned";
  }

  // Pagination
  prevBtn.disabled = offset === 0;
  nextBtn.disabled = totalCount === null || offset + limit >= totalCount;

  // Determine columns
  const columns = Object.keys(currentData[0]);

  // Build header
  tableHead.innerHTML = "";
  columns.forEach(function (col) {
    const th = document.createElement("th");
    th.textContent = col;
    th.title = "Click to sort";
    th.addEventListener("click", function () { sortTable(col); });
    tableHead.appendChild(th);
  });

  // Build rows
  tableBody.innerHTML = "";
  currentData.forEach(function (row) {
    const tr = document.createElement("tr");
    columns.forEach(function (col) {
      const td = document.createElement("td");
      const val = row[col];
      td.textContent = cellToString(val);
      td.title = cellToString(val);
      tr.appendChild(td);
    });
    tableBody.appendChild(tr);
  });
}

// ── Sorting ───────────────────────────────────────────────────
let sortCol = "";
let sortAsc = true;

function sortTable(col) {
  if (sortCol === col) {
    sortAsc = !sortAsc;
  } else {
    sortCol = col;
    sortAsc = true;
  }

  currentData.sort(function (a, b) {
    const va = cellToString(a[col]).toLowerCase();
    const vb = cellToString(b[col]).toLowerCase();
    if (va < vb) return sortAsc ? -1 : 1;
    if (va > vb) return sortAsc ? 1 : -1;
    return 0;
  });

  renderResults();
}

// ── Pagination ────────────────────────────────────────────────
prevBtn.addEventListener("click", function () {
  const limitEl = document.getElementById("limit");
  const offsetEl = document.getElementById("offset");
  const limit = parseInt(limitEl.value) || 100;
  const offset = parseInt(offsetEl.value) || 0;
  offsetEl.value = Math.max(0, offset - limit);
  runQuery();
});

nextBtn.addEventListener("click", function () {
  const limitEl = document.getElementById("limit");
  const offsetEl = document.getElementById("offset");
  const limit = parseInt(limitEl.value) || 100;
  const offset = parseInt(offsetEl.value) || 0;
  offsetEl.value = offset + limit;
  runQuery();
});

// ── Export CSV ─────────────────────────────────────────────────
csvBtn.addEventListener("click", function () {
  if (!currentData || currentData.length === 0) return;

  const columns = Object.keys(currentData[0]);
  const lines = [];

  // Header row
  lines.push(columns.map(escapeCsv).join(","));

  // Data rows
  currentData.forEach(function (row) {
    const vals = columns.map(function (col) {
      return escapeCsv(cellToString(row[col]));
    });
    lines.push(vals.join(","));
  });

  downloadFile(lines.join("\r\n"), "sn-export.csv", "text/csv");
});

// ── Export JSON ───────────────────────────────────────────────
jsonBtn.addEventListener("click", function () {
  if (!currentData || currentData.length === 0) return;
  const json = JSON.stringify(currentData, null, 2);
  downloadFile(json, "sn-export.json", "application/json");
});

// ── Helpers ───────────────────────────────────────────────────
function cellToString(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "object") {
    // display_value mode "all" returns {display_value, value, link}
    if (val.display_value !== undefined) return String(val.display_value);
    return JSON.stringify(val);
  }
  return String(val);
}

function escapeCsv(str) {
  if (str === null || str === undefined) str = "";
  str = String(str);
  if (str.includes('"') || str.includes(",") || str.includes("\n") || str.includes("\r")) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove("hidden");
}

function hideError() {
  errorBox.classList.add("hidden");
}
