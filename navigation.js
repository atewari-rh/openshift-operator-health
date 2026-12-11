/* Shared navigation controls; the preference is restored before first paint. */
(() => {
  const root = document.documentElement;
  const compact = window.matchMedia("(max-width: 767px)");
  const preferenceKey = "openshift-operator-health.sidebar-collapsed";
  const toggle = document.getElementById("sidebar-toggle");
  if (!toggle) return;

  function savedPreference() {
    try { return localStorage.getItem(preferenceKey) === "true"; }
    catch { return false; }
  }

  function setCollapsed(collapsed) {
    root.classList.toggle("sidebar-collapsed", collapsed);
    const label = collapsed ? "Expand navigation" : "Collapse navigation";
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    const text = toggle.querySelector(".sidebar-label");
    if (text) text.textContent = label;
  }

  setCollapsed(compact.matches || savedPreference());
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    const collapsed = !root.classList.contains("sidebar-collapsed");
    setCollapsed(collapsed);
    if (!compact.matches) {
      try { localStorage.setItem(preferenceKey, String(collapsed)); }
      catch { /* Navigation also works when storage is unavailable. */ }
    }
  });
  compact.addEventListener("change", () => setCollapsed(compact.matches || savedPreference()));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !root.classList.contains("sidebar-collapsed")) {
      setCollapsed(true);
      if (document.activeElement && document.activeElement.closest(".app-sidebar")) toggle.focus();
    }
  });
})();
