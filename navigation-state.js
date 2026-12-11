/* Set the sidebar width before the first paint. */
(() => {
  let collapsed = window.matchMedia("(max-width: 767px)").matches;
  try {
    collapsed ||= localStorage.getItem("openshift-operator-health.sidebar-collapsed") === "true";
  } catch { /* Keep the responsive default when storage is unavailable. */ }
  document.documentElement.classList.toggle("sidebar-collapsed", collapsed);
})();
