var app = {};

app.tab = {
  /* `type` records the new tab as the drawing surface (see interface.js). */
  "open": function (url, type) {
    chrome.tabs.create({"url": url, "active": true}, function (tab) {
      if (tab && type) surface.write(type, tab.id);
    });
  },
  "inject": function (tabId, details, callback) {
    chrome.scripting.executeScript({
      "target": {"tabId": tabId},
      "files": [details.file]
    }, callback);
  },
  "query": function (options, callback) {
    chrome.tabs.query(options, function (tabs) {
      if (tabs && tabs.length) callback(tabs);
    });
  }
};

app.button = {
  "icon": function (state, tabId) {
    var options = {};
    if (tabId) options["tabId"] = tabId;
    options["path"] = {
      "16": "/img/" + (state ? state + '/' : '') + "16.png",
      "32": "/img/" + (state ? state + '/' : '') + "32.png",
      "48": "/img/" + (state ? state + '/' : '') + "48.png",
      "64": "/img/" + (state ? state + '/' : '') + "64.png"
    };
    chrome.action.setIcon(options, function () {
      return chrome.runtime.lastError;
    });
  }
};

importScripts("/js/interface.js");
