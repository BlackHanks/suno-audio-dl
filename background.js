'use strict';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (!message || !message.type) {
        sendResponse({ ok: false, error: 'Invalid message' });
        return;
      }

      if (message.type === 'DOWNLOAD_DATA_URL') {
        const downloadId = await chrome.downloads.download({
          url: message.dataUrl,
          filename: message.filename,
          saveAs: false
        });
        sendResponse({ ok: true, downloadId });
        return;
      }

      if (message.type === 'DOWNLOAD_TEXT_FILE') {
        const dataUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(String(message.text || ''))}`;
        const downloadId = await chrome.downloads.download({
          url: dataUrl,
          filename: message.filename,
          saveAs: false
        });
        sendResponse({ ok: true, downloadId });
        return;
      }

      if (message.type === 'FLASH_BADGE') {
        const tabId = sender && sender.tab ? sender.tab.id : message.tabId;
        const opts = typeof tabId === 'number' ? { text: message.text || 'OK', tabId } : { text: message.text || 'OK' };
        await chrome.action.setBadgeBackgroundColor({
          color: '#16a34a',
          ...(typeof tabId === 'number' ? { tabId } : {})
        });
        await chrome.action.setBadgeText(opts);
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();
  return true;
});
