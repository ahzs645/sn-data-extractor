// Page-world script: reads window.g_ck which is only accessible here
document.addEventListener("sndeGetToken", function () {
  var token = "";
  try {
    token = window.g_ck || "";
  } catch (e) {}

  // Fallback: hidden input used in some UI versions
  if (!token) {
    try {
      var el = document.querySelector("input#sysparm_ck");
      if (el) token = el.value;
    } catch (e) {}
  }

  document.body.setAttribute("data-snde-token", token);
  document.body.setAttribute("data-snde-instance", location.origin);
});

// Read the active form from the page world. ServiceNow exposes g_form to page
// scripts, but not directly to a Manifest V3 content script's isolated world.
document.addEventListener("sndeGetActiveRecord", function () {
  var result = null;

  try {
    if (window.g_form && typeof window.g_form.getUniqueValue === "function") {
      var sysId = window.g_form.getUniqueValue() || "";
      var table = typeof window.g_form.getTableName === "function"
        ? window.g_form.getTableName()
        : "";
      var fields = [];
      var seen = {};
      var elements = window.g_form.elements || [];
      var variableEditorControls = 0;

      for (var i = 0; i < elements.length; i++) {
        var element = elements[i];
        var name = element && (element.fieldName ||
          (typeof element.getName === "function" ? element.getName() : ""));
        if (!name || seen[name]) continue;
        // Variable-editor formatters use generated ni.VE... names. They are not
        // real fields and calling g_form methods on them produces noisy errors.
        if (name.indexOf("ni.VE") === 0) {
          variableEditorControls++;
          continue;
        }
        seen[name] = true;

        var value = "";
        var displayValue = "";
        var label = name;
        try { value = window.g_form.getValue(name) || ""; } catch (e) {}
        try { label = window.g_form.getLabelOf(name) || name; } catch (e) {}
        try {
          var displayBox = window.g_form.getDisplayBox(name);
          if (displayBox) displayValue = displayBox.value || displayBox.textContent || "";
        } catch (e) {}

        fields.push({
          name: name,
          label: label,
          value: value,
          display_value: displayValue || value,
          is_variable: name.indexOf("variables.") === 0,
        });
      }

      // Classic catalog task forms may render variables as IO:<definition_sys_id>
      // controls without exposing variables.<name> entries through g_form.
      var catalogControls = document.querySelectorAll(
        'input[id^="IO:"], select[id^="IO:"], textarea[id^="IO:"]'
      );
      for (var c = 0; c < catalogControls.length; c++) {
        var control = catalogControls[c];
        var controlId = control.id || "";
        if (!/^IO:[0-9a-f]{32}$/i.test(controlId) || seen[controlId]) continue;
        seen[controlId] = true;

        var rawValue = control.value || "";
        var catalogDisplayValue = rawValue;
        if (control.type === "checkbox") {
          rawValue = control.checked ? (control.value || "true") : "false";
          catalogDisplayValue = control.checked ? "true" : "false";
        } else if (control.type === "radio") {
          if (!control.checked) continue;
        } else if (control.tagName === "SELECT") {
          var selected = control.options && control.selectedIndex >= 0
            ? control.options[control.selectedIndex]
            : null;
          if (selected) catalogDisplayValue = selected.text || rawValue;
        }

        var referenceDisplay = document.getElementById("sys_display." + controlId);
        if (referenceDisplay && referenceDisplay.value) {
          catalogDisplayValue = referenceDisplay.value;
        }

        var labelNode = document.getElementById("label." + controlId);
        if (!labelNode) {
          var labels = document.getElementsByTagName("label");
          for (var l = 0; l < labels.length; l++) {
            if (labels[l].htmlFor === controlId) {
              labelNode = labels[l];
              break;
            }
          }
        }
        var catalogLabel = labelNode
          ? String(labelNode.textContent || "").replace(/\s+/g, " ").trim()
          : controlId;

        fields.push({
          name: controlId,
          label: catalogLabel,
          value: rawValue,
          display_value: catalogDisplayValue,
          is_variable: true,
          variable_sys_id: controlId.slice(3),
          source: "catalog_control",
        });
      }

      if (table && /^[0-9a-f]{32}$/i.test(sysId)) {
        result = {
          table: table,
          sys_id: sysId,
          number: (function () {
            try { return window.g_form.getValue("number") || ""; } catch (e) { return ""; }
          })(),
          title: document.title || "",
          url: location.href,
          fields: fields,
          variable_editor_controls: variableEditorControls,
          source: "g_form",
        };
      }
    }
  } catch (e) {}

  // Workspace record routes often expose the table and sys_id in the URL even
  // when g_form is not present in the current frame.
  if (!result) {
    try {
      var pathMatch = location.pathname.match(/\/record\/([^/]+)\/([0-9a-f]{32})(?:\/|$)/i);
      var classicMatch = location.pathname.match(/\/([^/]+)\.do$/i);
      var urlSysId = new URL(location.href).searchParams.get("sys_id") || "";
      if (pathMatch) {
        result = {
          table: decodeURIComponent(pathMatch[1]),
          sys_id: pathMatch[2],
          number: "",
          title: document.title || "",
          url: location.href,
          fields: [],
          source: "workspace_url",
        };
      } else if (classicMatch && /^[0-9a-f]{32}$/i.test(urlSysId)) {
        result = {
          table: decodeURIComponent(classicMatch[1]),
          sys_id: urlSysId,
          number: "",
          title: document.title || "",
          url: location.href,
          fields: [],
          source: "classic_url",
        };
      }
    } catch (e) {}
  }

  document.body.setAttribute("data-snde-active-record", result ? JSON.stringify(result) : "");
});
