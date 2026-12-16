(function () {
  'use strict';
  var statusEl = document.getElementById('status');

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }

  function send(action) {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (!tab) { setStatus('No active tab found.'); return; }
      chrome.tabs.sendMessage(tab.id, { type: 'ckml-action', action: action }, function (res) {
        if (chrome.runtime.lastError) {
          setStatus('Panel not found in this tab. Open the Copernicus Browser tab and reload the page.');
          return;
        }
        if (!res) { setStatus('No response.'); return; }
        if (action === 'toggle') {
          setStatus(res.open ? 'Panel open. You can choose a file.' : 'Panel closed.');
        } else if (action === 'clear') {
          setStatus('Layers cleared.');
        }
      });
    });
  }

  document.getElementById('toggle').addEventListener('click', function () { send('toggle'); });
  document.getElementById('clear').addEventListener('click', function () { send('clear'); });
})();
