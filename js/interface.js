/*
  Toolbar button, context menu and message routing for the service worker.

  MV3 workers are torn down when idle, so nothing that has to outlive a click
  may live in a module variable. The id of the tab/window holding the drawing
  surface goes to chrome.storage.session and is re-validated on every use
  (BUG-7).
*/

/* Where the drawing UI currently lives, in "tab" or "win" mode. */
var surface = {
  "read": function (callback) {
    chrome.storage.session.get({"surface": null}, function (stored) {
      callback(stored && stored.surface ? stored.surface : null);
    });
  },
  "write": function (type, id) {
    chrome.storage.session.set({"surface": {"type": type, "id": id}});
  },
  "clear": function () {
    chrome.storage.session.remove("surface");
  },
  "clearIf": function (type, id) {
    surface.read(function (current) {
      if (current && current.type === type && current.id === id) surface.clear();
    });
  }
};

var interface = {
  "url": '',
  "path": chrome.runtime.getURL("/ui/index.html"),
  "close": function (context) {
    surface.read(function (current) {
      if (!current) return;
      if (context === "tab" && current.type === "tab") chrome.tabs.remove(current.id, ignoreError);
      if (context === "win" && current.type === "win") chrome.windows.remove(current.id, ignoreError);
      surface.clear();
    });
  },
  "create": function () {
    chrome.storage.local.get({"width": 950, "height": 650}, function (storage) {
      chrome.windows.getCurrent(function (win) {
        var width = storage.width;
        var height = storage.height;
        chrome.windows.create({
          "url": interface.url,
          "type": "popup",
          "width": width,
          "height": height,
          "top": Math.max(0, (win.top || 0) + Math.round(((win.height || height) - height) / 2)),
          "left": Math.max(0, (win.left || 0) + Math.round(((win.width || width) - width) / 2))
        }, function (created) {
          if (created) surface.write("win", created.id);
        });
      });
    });
  }
};

var ignoreError = function () {
  return chrome.runtime.lastError;
};

var button = {
  "init": function (callback) {
    chrome.storage.local.get({"context": "page"}, function (storage) {
      interface.url = interface.path + '?' + storage.context;
      app.button.icon(storage.context === "page" ? "OFF" : "ON", null);
      chrome.action.setPopup({
        "popup": storage.context === "popup" ? interface.url : ''
      }, function () {
        ignoreError();
        if (callback) callback();
      });
    });
  },
  /*
    BUG-25: drawing is impossible on chrome:// pages, the Web Store and the PDF
    viewer. Say so on the badge instead of failing silently.
  */
  "warn": function (tabId) {
    chrome.action.setBadgeBackgroundColor({"color": [240, 104, 104, 255]});
    chrome.action.setBadgeText({"tabId": tabId, "text": "!"});
    chrome.action.setTitle({
      "tabId": tabId,
      "title": chrome.i18n.getMessage("msg_inject_error") || "Web Paint cannot draw on this page"
    });
    setTimeout(function () {
      chrome.action.setBadgeText({"tabId": tabId, "text": ''}, ignoreError);
    }, 4000);
  },
  "page": function (tabId, request) {
    app.tab.inject(tabId, {"file": "/js/inject.js"}, function () {
      if (chrome.runtime.lastError) return button.warn(tabId);
      chrome.tabs.sendMessage(tabId, request, {"frameId": 0}, ignoreError);
    });
  },
  "click": function () {
    chrome.storage.local.get({"context": "page"}, function (storage) {
      interface.url = interface.path + '?' + storage.context;
      /*  */
      if (storage.context === "page") {
        app.tab.query({"active": true, "currentWindow": true}, function (tabs) {
          button.page(tabs[0].id, {"action": "toggle-overlay"});
        });
        return;
      }
      /*
        Re-validate the stored id rather than trusting it: the tab or window may
        be long gone, and a stale id used to spawn an endless pile of duplicates.
      */
      if (storage.context === "tab") {
        surface.read(function (current) {
          if (!current || current.type !== "tab") return app.tab.open(interface.url, "tab");
          chrome.tabs.update(current.id, {"active": true}, function (tab) {
            if (chrome.runtime.lastError || !tab) return app.tab.open(interface.url, "tab");
            chrome.windows.update(tab.windowId, {"focused": true}, ignoreError);
          });
        });
      } else if (storage.context === "win") {
        surface.read(function (current) {
          if (!current || current.type !== "win") return interface.create();
          chrome.windows.update(current.id, {"focused": true}, function (win) {
            if (chrome.runtime.lastError || !win) interface.create();
          });
        });
      }
    });
  }
};

var contextmenu = {
  "click": function (e) {
    chrome.storage.local.get({"context": "page"}, function (storage) {
      interface.close(storage.context);
      interface.url = interface.path + '?' + e.menuItemId;
      chrome.storage.local.set({"context": e.menuItemId}, function () {
        app.button.icon(e.menuItemId === "page" ? "OFF" : "ON", null);
        chrome.action.setPopup({
          "popup": e.menuItemId === "popup" ? interface.url : ''
        }, ignoreError);
      });
    });
  },
  /*
    BUG-7: creating these on every worker start raised "duplicate id" errors.
    They persist on their own, so they are only (re)built on install and on
    browser start, and removeAll keeps that idempotent.

    BUG-27: MV3 replaced the "browser_action" context with "action"; the old
    value silently prevented every item from being created.
  */
  "create": function () {
    chrome.contextMenus.removeAll(function () {
      chrome.storage.local.get({"context": "page"}, function (storage) {
        var items = [
          {"id": "tab", "message": "context_1", "fallback": "Open in tab"},
          {"id": "page", "message": "context_2", "fallback": "Open in page"},
          {"id": "win", "message": "context_3", "fallback": "Open in window"},
          {"id": "popup", "message": "context_4", "fallback": "Open in popup"}
        ];
        items.forEach(function (item) {
          chrome.contextMenus.create({
            "id": item.id,
            "type": "radio",
            "title": chrome.i18n.getMessage(item.message) || item.fallback,
            "contexts": ["action"],
            "checked": storage.context === item.id
          }, ignoreError);
        });
      });
    });
  }
};

/* Forward a UI request to the content script running on the active tab. */
var forward = function (message) {
  app.tab.query({"active": true, "currentWindow": true}, function (tabs) {
    chrome.tabs.sendMessage(tabs[0].id, message, ignoreError);
  });
};

var nextPhotoCapture = 0;
var capturePhotoPage = async function (request, tabId) {
  if (request.step !== "image") {
    return chrome.tabs.sendMessage(tabId, {
      "action": "photo-capture-view", "step": request.step, "left": request.left, "top": request.top
    }, {"frameId": 0});
  }
  var time = Math.max(Date.now(), nextPhotoCapture);
  nextPhotoCapture = time + 580;
  if (time > Date.now()) await new Promise(function (resolve) {setTimeout(resolve, time - Date.now())});
  var tab = await chrome.tabs.get(tabId);
  if (!tab.active) throw new Error("The drawing tab is no longer active");
  var image = await chrome.tabs.captureVisibleTab(tab.windowId, {"format": "png"});
  if (!(await chrome.tabs.get(tabId)).active) throw new Error("The drawing tab is no longer active");
  return {"image": image};
};

chrome.runtime.onMessage.addListener(function (request, sender, respond) {
  /*
    BUG-16: anything without a recognised action used to be relayed to the
    active tab as {action: undefined}, producing connection errors on every
    tab with no content script.
  */
  if (!request || !request.action) return;
  if (request.action === "photo-capture") {
    if (!sender.tab || !sender.url || sender.url.split('?')[0] !== interface.path) return;
    capturePhotoPage(request, sender.tab.id).then(respond, function (error) {respond({"error": error.message})});
    return true;
  }
  if (request.action === "icon") {
    if (sender.tab) app.button.icon(request.state, sender.tab.id);
    return;
  }
  if (request.action === "opened") {
    chrome.action.setBadgeText({"text": ''}, ignoreError);
    return;
  }
  if (["print", "close", "passthrough"].indexOf(request.action) !== -1) {
    if (sender.tab) chrome.tabs.sendMessage(sender.tab.id, request, {"frameId": 0}, ignoreError);
    else forward(request);
  }
});

/* F-9: Alt+Shift+W toggles click-through even while the page has focus. */
chrome.commands.onCommand.addListener(function (command, tab) {
  if (command === "toggle-passthrough") {
    forward({"action": "passthrough", "state": "toggle"});
    return;
  }
  if (command !== "toggle-pen-shape" && command !== "frame-thirds") return;
  var request = {"action": "tool-command", "command": command};
  if (tab && tab.id != null) return button.page(tab.id, request);
  app.tab.query({"active": true, "currentWindow": true}, function (tabs) {
    button.page(tabs[0].id, request);
  });
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  surface.clearIf("tab", tabId);
});
chrome.windows.onRemoved.addListener(function (windowId) {
  surface.clearIf("win", windowId);
});

chrome.runtime.onInstalled.addListener(contextmenu.create);
chrome.runtime.onStartup.addListener(contextmenu.create);
chrome.contextMenus.onClicked.addListener(contextmenu.click);

button.init();
chrome.action.onClicked.addListener(button.click);
