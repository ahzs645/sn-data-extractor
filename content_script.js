// Inject the page-world script so we can read window.g_ck
(function injectPageScript() {
  const s = document.createElement("script");
  s.src = chrome.runtime.getURL("injector.js");
  s.onload = function () { this.remove(); };
  (document.head || document.documentElement).appendChild(s);
})();

// Listen for messages from the popup
chrome.runtime.onMessage.addListener(function (request, sender, sendResponse) {
  if (request.method === "getToken") {
    // Ask the injected page-world script to write the token to the DOM
    document.dispatchEvent(new CustomEvent("sndeGetToken"));

    // Small delay to let the injector write the attribute
    setTimeout(function () {
      const token = document.body.getAttribute("data-snde-token") || "";
      const instance = document.body.getAttribute("data-snde-instance") || location.origin;
      sendResponse({ token: token, instance: instance });
    }, 100);

    return true; // keep channel open for async sendResponse
  }

  if (request.method === "snQuery") {
    const params = new URLSearchParams();
    if (request.query) params.set("sysparm_query", request.query);
    if (request.fields) params.set("sysparm_fields", request.fields);
    if (request.limit) params.set("sysparm_limit", request.limit);
    if (request.offset) params.set("sysparm_offset", request.offset);
    params.set("sysparm_display_value", request.displayValue || "false");
    params.set("sysparm_exclude_reference_link", "true");

    const url = `/api/now/table/${encodeURIComponent(request.table)}?${params.toString()}`;

    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
    };
    if (request.token) headers["X-UserToken"] = request.token;

    fetch(url, { method: "GET", headers: headers })
      .then(function (response) {
        const totalCount = response.headers.get("X-Total-Count");
        return response.json().then(function (json) {
          sendResponse({
            success: true,
            result: json.result || [],
            totalCount: totalCount ? Number(totalCount) : null,
          });
        });
      })
      .catch(function (err) {
        sendResponse({ success: false, error: err.message });
      });

    return true; // keep channel open for async sendResponse
  }

  if (request.method === "detectList") {
    // Find all list tables on the page and extract their metadata
    const lists = [];
    document.querySelectorAll("table.data_list_table[glide_table]").forEach(function (tbl) {
      const table = tbl.getAttribute("glide_table") || "";
      const query = tbl.getAttribute("glide_list_query") || "";
      const totalRows = tbl.getAttribute("total_rows") || "";
      const listId = tbl.getAttribute("data-list_id") || tbl.getAttribute("glide_list_edit_id") || "";

      // Extract visible column names from <th> headers
      const columns = [];
      tbl.querySelectorAll("thead tr:first-child th.list_header_cell").forEach(function (th) {
        const name = th.getAttribute("name");
        if (name) columns.push(name);
      });

      // Extract column labels
      const labels = [];
      tbl.querySelectorAll("thead tr:first-child th.list_header_cell").forEach(function (th) {
        const label = th.getAttribute("glide_label") || th.getAttribute("name") || "";
        labels.push(label);
      });

      if (table) {
        lists.push({
          table: table,
          query: query,
          totalRows: totalRows,
          listId: listId,
          columns: columns,
          labels: labels,
        });
      }
    });

    sendResponse({ success: true, lists: lists });
    return true;
  }

  if (request.method === "getMyGroups") {
    // Resolve the current user's group sys_ids (replaces javascript:getMyGroups())
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
    };
    if (request.token) headers["X-UserToken"] = request.token;

    // Get current user's sys_id first
    fetch("/api/now/table/sys_user?sysparm_query=user_name=" + encodeURIComponent(request.userName || "") + "&sysparm_fields=sys_id&sysparm_limit=1", {
      method: "GET", headers: headers,
    })
      .then(function (r) { return r.json(); })
      .then(function (userData) {
        if (!userData.result || !userData.result[0]) {
          // Fallback: try getting groups via sys_user_grmember with current user
          return fetch("/api/now/table/sys_user_grmember?sysparm_query=user.user_name=" + encodeURIComponent(request.userName || "") + "&sysparm_fields=group&sysparm_limit=100", {
            method: "GET", headers: headers,
          }).then(function (r) { return r.json(); });
        }
        var userId = userData.result[0].sys_id;
        return fetch("/api/now/table/sys_user_grmember?sysparm_query=user=" + userId + "&sysparm_fields=group&sysparm_limit=100", {
          method: "GET", headers: headers,
        }).then(function (r) { return r.json(); });
      })
      .then(function (grpData) {
        var groupIds = (grpData.result || []).map(function (m) {
          return typeof m.group === "object" ? m.group.value : m.group;
        });
        sendResponse({ success: true, groupIds: groupIds });
      })
      .catch(function (err) {
        sendResponse({ success: false, error: err.message });
      });

    return true;
  }

  if (request.method === "getCurrentUser") {
    // Get the current logged-in user's info
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
    };
    if (request.token) headers["X-UserToken"] = request.token;

    fetch("/api/now/table/sys_user?sysparm_query=sys_id=javascript:gs.getUserID()&sysparm_fields=sys_id,user_name,name&sysparm_limit=1&sysparm_display_value=false", {
      method: "GET", headers: headers,
    })
      .then(function (r) { return r.json(); })
      .then(function (json) {
        // If the javascript: didn't work, try another approach
        if (!json.result || json.result.length === 0) {
          // Try the session API
          return fetch("/api/now/ui/user", { method: "GET", headers: headers })
            .then(function (r) { return r.json(); });
        }
        return json;
      })
      .then(function (json) {
        var user = json.result;
        if (Array.isArray(user)) user = user[0];
        sendResponse({
          success: true,
          userId: user ? (user.sys_id || "") : "",
          userName: user ? (user.user_name || "") : "",
          displayName: user ? (user.name || user.user_display_name || "") : "",
        });
      })
      .catch(function (err) {
        sendResponse({ success: false, error: err.message });
      });

    return true;
  }

  if (request.method === "getTables") {
    const url =
      "/api/now/table/sys_db_object?sysparm_limit=500&sysparm_fields=name,label" +
      "&sysparm_query=sys_update_nameISNOTEMPTY^nameNOT LIKE$&sysparm_no_count=true" +
      "&sysparm_display_value=false";

    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
    };
    if (request.token) headers["X-UserToken"] = request.token;

    fetch(url, { method: "GET", headers: headers })
      .then(function (response) {
        return response.json();
      })
      .then(function (json) {
        sendResponse({ success: true, result: json.result || [] });
      })
      .catch(function (err) {
        sendResponse({ success: false, error: err.message });
      });

    return true;
  }
});
