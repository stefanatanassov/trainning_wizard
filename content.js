(function sendContext() {
  const payload = {
    type: "pageContext",
    userAgent: navigator.userAgent,
    href: window.location.href,
    timestamp: Date.now()
  };

  chrome.runtime.sendMessage(payload, () => {
    // Intentionally ignore errors when the service worker is asleep.
    void chrome.runtime.lastError;
  });
})();
