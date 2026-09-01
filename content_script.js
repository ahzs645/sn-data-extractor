// Inject the page-world script so we can read window.g_ck
(function injectPageScript() {
  const s = document.createElement("script");
  s.src = chrome.runtime.getURL("injector.js");
  s.onload = function () { this.remove(); };
  (document.head || document.documentElement).appendChild(s);
})();

function sndeHeaders(token) {
  var headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "Cache-Control": "no-cache",
  };
  if (token) headers["X-UserToken"] = token;
  return headers;
}

function sndeFetchJson(url, token) {
  return fetch(url, { method: "GET", headers: sndeHeaders(token) })
    .then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (json) {
        if (!response.ok) {
          var detail = json && json.error && (json.error.detail || json.error.message);
          throw new Error(detail || ("HTTP " + response.status + " for " + url));
        }
        return json;
      });
    });
}

function sndeTableUrl(table, options) {
  var params = new URLSearchParams();
  options = options || {};
  if (options.query) params.set("sysparm_query", options.query);
  if (options.fields) params.set("sysparm_fields", options.fields);
  if (options.limit) params.set("sysparm_limit", String(options.limit));
  params.set("sysparm_display_value", options.displayValue || "all");
  params.set("sysparm_exclude_reference_link", options.excludeReferenceLink ? "true" : "false");
  return "/api/now/table/" + encodeURIComponent(table) + "?" + params.toString();
}

function sndeRawValue(value) {
  if (value && typeof value === "object" && value.value !== undefined) return value.value;
  return value === null || value === undefined ? "" : value;
}

function sndeDisplayValue(value) {
  if (value && typeof value === "object" && value.display_value !== undefined) {
    return value.display_value;
  }
  return sndeRawValue(value);
}

function sndeReferences(record) {
  return Object.keys(record || {}).filter(function (name) {
    var value = record[name];
    return value && typeof value === "object" && value.link && value.value;
  }).map(function (name) {
    var value = record[name];
    var tableMatch = String(value.link).match(/\/table\/([^/?]+)/);
    return {
      field: name,
      table: tableMatch ? decodeURIComponent(tableMatch[1]) : "",
      sys_id: value.value,
      display_value: value.display_value || "",
      api_url: value.link,
    };
  });
}

function sndeCatalogVariables(requestItemId, token) {
  if (!requestItemId) return Promise.resolve([]);

  var mtomUrl = sndeTableUrl("sc_item_option_mtom", {
    query: "request_item=" + requestItemId,
    fields: "sys_id,request_item,sc_item_option",
    limit: 1000,
    displayValue: "all",
  });

  return sndeFetchJson(mtomUrl, token).then(function (mtomJson) {
    var links = mtomJson.result || [];
    var optionIds = links.map(function (link) {
      return sndeRawValue(link.sc_item_option);
    }).filter(Boolean);
    if (!optionIds.length) return [];

    return sndeFetchJson(sndeTableUrl("sc_item_option", {
      query: "sys_idIN" + optionIds.join(","),
      fields: "sys_id,item_option_new,value",
      limit: optionIds.length,
      displayValue: "all",
    }), token).then(function (optionJson) {
      var options = optionJson.result || [];
      var definitionIds = options.map(function (option) {
        return sndeRawValue(option.item_option_new);
      }).filter(Boolean);

      if (!definitionIds.length) {
        return options.map(function (option) {
          return {
            name: "",
            label: sndeDisplayValue(option.item_option_new),
            value: sndeRawValue(option.value),
            display_value: sndeDisplayValue(option.value),
            option_sys_id: sndeRawValue(option.sys_id),
          };
        });
      }

      return sndeFetchJson(sndeTableUrl("item_option_new", {
        query: "sys_idIN" + definitionIds.join(","),
        fields: "sys_id,name,question_text,type,reference",
        limit: definitionIds.length,
        displayValue: "all",
      }), token).then(function (definitionJson) {
        var definitions = {};
        (definitionJson.result || []).forEach(function (definition) {
          definitions[sndeRawValue(definition.sys_id)] = definition;
        });

        return options.map(function (option) {
          var definitionId = sndeRawValue(option.item_option_new);
          var definition = definitions[definitionId] || {};
          return {
            name: sndeRawValue(definition.name),
            label: sndeRawValue(definition.question_text) || sndeDisplayValue(option.item_option_new),
            value: sndeRawValue(option.value),
            display_value: sndeDisplayValue(option.value),
            type: sndeDisplayValue(definition.type),
            reference_table: sndeRawValue(definition.reference),
            option_sys_id: sndeRawValue(option.sys_id),
            definition_sys_id: definitionId,
          };
        });
      });
    });
  });
}

function sndeExtractTicket(metadata, token) {
  var errors = [];
  var recordUrl = "/api/now/table/" + encodeURIComponent(metadata.table) + "/" +
    encodeURIComponent(metadata.sys_id) +
    "?sysparm_display_value=all&sysparm_exclude_reference_link=false";

  return sndeFetchJson(recordUrl, token).then(function (recordJson) {
    var record = recordJson.result || {};
    var requestItemId = metadata.table === "sc_req_item"
      ? metadata.sys_id
      : sndeRawValue(record.request_item);
    var attachmentIds = [metadata.sys_id];
    if (requestItemId && requestItemId !== metadata.sys_id) attachmentIds.push(requestItemId);

    var journalPromise = sndeFetchJson(sndeTableUrl("sys_journal_field", {
      query: "element_id=" + metadata.sys_id + "^ORDERBYDESCsys_created_on",
      fields: "sys_id,name,element,value,sys_created_on,sys_created_by",
      limit: 10000,
      displayValue: "all",
    }), token).then(function (json) {
      return json.result || [];
    }).catch(function (error) {
      errors.push("Notes: " + error.message);
      return [];
    });

    var attachmentParams = new URLSearchParams();
    attachmentParams.set("sysparm_query", "table_sys_idIN" + attachmentIds.join(",") + "^ORDERBYDESCsys_created_on");
    attachmentParams.set("sysparm_limit", "10000");
    var attachmentPromise = sndeFetchJson("/api/now/attachment?" + attachmentParams.toString(), token).then(function (json) {
      return (json.result || []).map(function (attachment) {
        var attachmentId = sndeRawValue(attachment.sys_id);
        attachment.download_url = attachment.download_link ||
          location.origin + "/api/now/attachment/" + attachmentId + "/file";
        return attachment;
      });
    }).catch(function (error) {
      errors.push("Attachments: " + error.message);
      return [];
    });

    var variablePromise = sndeCatalogVariables(requestItemId, token).catch(function (error) {
      errors.push("Catalog variables: " + error.message);
      return [];
    });

    return Promise.all([journalPromise, attachmentPromise, variablePromise]).then(function (parts) {
      var formVariables = (metadata.fields || []).filter(function (field) {
        return field.is_variable;
      });
      var apiVariables = parts[2];
      var apiVariableNames = {};
      var formVariablesByName = {};
      var formVariablesByDefinition = {};
      var matchedFormVariables = {};
      formVariables.forEach(function (variable) {
        var formName = variable.name.replace(/^variables\./, "");
        formVariablesByName[formName] = variable;
        if (variable.variable_sys_id) {
          formVariablesByDefinition[variable.variable_sys_id] = variable;
        }
      });
      apiVariables.forEach(function (variable) {
        if (variable.name) apiVariableNames[variable.name] = true;
        variable.source = "catalog_storage";
        var formVariable = formVariablesByName[variable.name] ||
          formVariablesByDefinition[variable.definition_sys_id];
        if (formVariable && formVariable.display_value) {
          variable.display_value = formVariable.display_value;
          variable.source = "catalog_storage+form";
          matchedFormVariables[formVariable.name] = true;
        }
      });
      formVariables.forEach(function (variable) {
        var shortName = variable.name.replace(/^variables\./, "");
        if (!apiVariableNames[shortName] && !matchedFormVariables[variable.name]) {
          apiVariables.push({
            name: shortName,
            label: variable.label,
            value: variable.value,
            display_value: variable.display_value,
            definition_sys_id: variable.variable_sys_id || "",
            source: "form",
          });
        }
      });

      return {
        extracted_at: new Date().toISOString(),
        instance: location.origin,
        active_record: {
          table: metadata.table,
          sys_id: metadata.sys_id,
          number: sndeDisplayValue(record.number) || metadata.number || "",
          title: metadata.title,
          url: metadata.url,
          detected_by: metadata.source,
          variable_editor_controls: metadata.variable_editor_controls || 0,
        },
        form_fields: metadata.fields || [],
        record: record,
        notes: parts[0],
        variables: apiVariables,
        attachments: parts[1],
        references: sndeReferences(record),
        errors: errors,
      };
    });
  });
}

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

  if (request.method === "detectActiveRecord") {
    document.dispatchEvent(new CustomEvent("sndeGetActiveRecord"));

    setTimeout(function () {
      var raw = document.body.getAttribute("data-snde-active-record") || "";
      var record = null;
      try { record = raw ? JSON.parse(raw) : null; } catch (e) {}
      sendResponse({ success: true, record: record });
    }, 50);

    return true;
  }

  if (request.method === "extractActiveTicket") {
    sndeExtractTicket(request.record, request.token)
      .then(function (bundle) {
        sendResponse({ success: true, bundle: bundle });
      })
      .catch(function (error) {
        sendResponse({ success: false, error: error.message });
      });
    return true;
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
