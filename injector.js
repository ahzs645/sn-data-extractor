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
