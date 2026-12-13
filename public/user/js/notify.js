/* Toast notifications for customer pages.
   window.pwNotify(message, "success" | "error" | "warning")
   A server flash message can be passed with <div data-pw-flash data-type=".." data-message=".."></div> */
(function () {
  "use strict";
  var stack;

  function container() {
    if (!stack) {
      stack = document.createElement("div");
      stack.className = "pw-toasts";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }

  window.pwNotify = function (message, type) {
    if (!message) return;
    var toast = document.createElement("div");
    toast.className = "pw-toast " + (type || "success");
    toast.setAttribute("role", type === "error" ? "alert" : "status");

    var text = document.createElement("span");
    text.textContent = message;
    var close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "×";
    close.addEventListener("click", function () { toast.remove(); });

    toast.appendChild(text);
    toast.appendChild(close);
    container().appendChild(toast);
    setTimeout(function () { toast.remove(); }, type === "error" ? 7000 : 4500);
  };

  document.addEventListener("DOMContentLoaded", function () {
    var flash = document.querySelector("[data-pw-flash]");
    if (flash && flash.dataset.message) window.pwNotify(flash.dataset.message, flash.dataset.type || "success");
  });
})();