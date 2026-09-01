# SN Data Extractor

A Chrome extension for extracting the active ServiceNow record or querying a
ServiceNow table with the current signed-in browser session.

## Active Ticket mode

Open a ServiceNow record form and then open the extension. When the record can
be detected, **Active Ticket** is selected automatically. Click **Extract
Ticket** to build one JSON bundle containing:

- the saved record fields with raw and display values;
- the current form-field snapshot, including unsaved values exposed by
  `g_form`;
- comments and work notes from `sys_journal_field`;
- catalog variables for an RITM or catalog task;
- attachment metadata and authenticated download URLs from the active record
  and its RITM;
- reference-field identifiers, display values, tables, and API URLs;
- per-section warnings when a ServiceNow ACL prevents part of the extraction.

The extension reads data using the permissions of the signed-in ServiceNow
user. It does not bypass ACLs. Attachment file contents are not embedded in the
JSON export; each attachment includes a download URL.

On classic catalog-task forms, generated `ni.VE...` formatter elements are
ignored and visible `IO:<sys_id>` variable controls are matched to their saved
catalog-variable definitions. This keeps internal formatter noise out of the
form snapshot while preserving visible display values.

## Loading the extension

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select this directory.
4. After changing the extension, click **Reload** on its extension card and
   refresh the ServiceNow page.

## Table Query mode

Use **Table Query** to run an encoded query against any permitted ServiceNow
table, detect lists from the current page, and export CSV or JSON results.
