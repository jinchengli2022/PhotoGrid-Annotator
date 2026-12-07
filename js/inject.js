/*
  Content script: owns the iframe that hosts the drawing UI on the visited page.

  Re-injected on every toolbar click into the same isolated world, so the guard
  below keeps the listeners from stacking up.
*/
if (typeof config === "undefined" || !config) {
  var config = {
    "iframe": null,
    "hint": null,
    "passthrough": false,
    "origin": new URL(chrome.runtime.getURL("/")).origin,
    "ready": false,
    "pendingTools": [],
    "listener": function (request, sender, respond) {
      if (!request || !request.action) return;
      if (request.action === "photo-capture-view") {
        config.capture.handle(request).then(respond, function (error) {respond({"error": error.message})});
        return true;
      }
      if (request.action === "print") window.print();
      if (request.action === "close") config.interface.hide();
      if (request.action === "toggle-overlay") config.interface.toggle();
      if (request.action === "tool-command") config.interface.useTool(request.command);
      if (request.action === "passthrough") {
        config.interface.passthrough(
          request.state === "toggle" ? !config.passthrough : !!request.state
        );
      }
    },
    "capture": {
      "before": null,
      "layout": function () {
        var root = document.scrollingElement || document.documentElement;
        var viewport = document.compatMode === "BackCompat" && document.body ? document.body : document.documentElement;
        var clientWidth = Math.min(window.innerWidth, viewport.clientWidth);
        var clientHeight = Math.min(window.innerHeight, viewport.clientHeight);
        return {
          "left": window.scrollX, "top": window.scrollY,
          "width": Math.max(root.scrollWidth, clientWidth),
          "height": Math.max(root.scrollHeight, clientHeight),
          "clientWidth": clientWidth, "clientHeight": clientHeight,
          "innerWidth": window.innerWidth, "innerHeight": window.innerHeight,
          "rtl": getComputedStyle(root).direction === "rtl"
        };
      },
      "restore": function () {
        var before = config.capture.before;
        if (!before) return;
        config.capture.before = null;
        window.scrollTo({"left": before.left, "top": before.top, "behavior": "instant"});
        if (before.snap) before.root.style.setProperty("scroll-snap-type", before.snap, before.priority);
        else before.root.style.removeProperty("scroll-snap-type");
      },
      "handle": async function (request) {
        var capture = config.capture;
        if (request.step === "start") {
          if (capture.before) throw new Error("A capture is already in progress");
          var root = document.scrollingElement || document.documentElement;
          var original = capture.layout();
          capture.before = {
            "root": root, "left": original.left, "top": original.top,
            "snap": root.style.getPropertyValue("scroll-snap-type"),
            "priority": root.style.getPropertyPriority("scroll-snap-type")
          };
          root.style.setProperty("scroll-snap-type", "none", "important");
          return original;
        } else if (request.step === "scroll" && capture.before) {
          window.scrollTo({"left": request.left, "top": request.top, "behavior": "instant"});
          await new Promise(function (resolve) {
            var timeout = window.setTimeout(resolve, 180);
            window.requestAnimationFrame(function () {
              window.requestAnimationFrame(function () {
                window.clearTimeout(timeout);
                resolve();
              });
            });
          });
        } else if (request.step === "restore") {
          capture.restore();
          return {};
        }
        return capture.layout();
      }
    },
    "interface": {
      "current": function () {
        return config.iframe && config.iframe.isConnected ? config.iframe : null;
      },
      "toggle": function () {
        config.iframe = config.interface.current();
        if (!config.iframe) return config.interface.show();
        config.interface.summon();
      },
      "sendTool": function (command) {
        config.iframe.contentWindow.postMessage({"wp": "tool-command", "command": command}, config.origin);
      },
      "useTool": function (command) {
        if (!config.interface.current()) config.interface.show();
        if (config.passthrough) config.interface.passthrough(false);
        if (config.ready) config.interface.sendTool(command);
        else config.pendingTools.push(command);
      },
      /*
        F-21: hiding the overlay throws the drawing away until the next click,
        so the button asks the UI for its toolbar first. A toolbar that was
        minimised — or left off-screen by a position saved in a bigger window —
        comes back and the drawing stays put; only a toolbar that is already in
        plain sight means the user wants the overlay off. The timeout keeps the
        plain toggle if the frame is too busy to answer.
      */
      "summon": function () {
        var iframe = config.interface.current();
        if (!iframe || !iframe.contentWindow) return config.interface.hide();
        var timer = 0;
        var done = false;
        var finish = function (summoned) {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          window.removeEventListener("message", reply);
          if (!summoned) config.interface.hide();
        };
        var reply = function (e) {
          if (e.source !== iframe.contentWindow) return;
          if (!e.data || e.data.wp !== "summon-result") return;
          finish(!!e.data.summoned);
        };
        window.addEventListener("message", reply);
        timer = window.setTimeout(function () {finish(false)}, 400);
        iframe.contentWindow.postMessage({"wp": "summon"}, config.origin);
      },
      "hide": function () {
        config.capture.restore();
        var iframe = config.interface.current();
        if (iframe) iframe.remove();
        config.iframe = null;
        config.ready = false;
        config.pendingTools = [];
        config.interface.passthrough(false);
        chrome.runtime.sendMessage({"action": "icon", "state": "OFF"}, config.ignoreError);
      },
      "show": function () {
        config.ready = false;
        config.pendingTools = [];
        config.iframe = document.createElement("iframe");
        config.iframe.className = "photo-web-drawing-frame";
        config.iframe.title = chrome.runtime.getManifest().name;
        /* Needed for "copy drawing to clipboard" from inside the frame. */
        config.iframe.setAttribute("allow", "clipboard-write");
        /*
          The page origin lets the UI keep a separate saved drawing per site.
          encodeURIComponent guards against an origin containing & or #.
        */
        config.iframe.src = chrome.runtime.getURL("/ui/index.html") +
          "?page&origin=" + encodeURIComponent(location.origin);
        /*  */
        config.iframe.style.top = "0";
        config.iframe.style.left = "0";
        config.iframe.style.margin = "0";
        config.iframe.style.border = "0";
        config.iframe.style.padding = "0";
        config.iframe.style.width = "100%";
        config.iframe.style.height = "100%";
        config.iframe.style.outline = "none";
        config.iframe.style.position = "fixed";
        config.iframe.style.zIndex = "2147483647";
        config.iframe.style.colorScheme = "normal";
        config.iframe.style.background = "transparent";
        /*  */
        document.documentElement.appendChild(config.iframe);
        chrome.runtime.sendMessage({"action": "icon", "state": "ON"}, config.ignoreError);
      },
      /*
        F-8: let the pointer reach the page underneath while the drawing stays
        on screen. The UI cannot be clicked in this state, so the only ways back
        are the keyboard shortcut and the Escape key, both handled down here in
        the page where the events still land.
      */
      "passthrough": function (state) {
        var iframe = config.interface.current();
        if (!iframe) {
          config.passthrough = false;
          config.interface.hint(false);
          return;
        }
        config.passthrough = !!state;
        iframe.style.pointerEvents = config.passthrough ? "none" : "auto";
        config.interface.hint(config.passthrough);
        iframe.contentWindow.postMessage({
          "wp": "passthrough-changed",
          "state": config.passthrough
        }, config.origin);
      },
      "hint": function (show) {
        if (config.hint) {
          config.hint.remove();
          config.hint = null;
        }
        if (!show) return;
        config.hint = document.createElement("div");
        config.hint.textContent = chrome.i18n.getMessage("msg_passthrough") ||
          "Web Paint: click-through is on — press Alt+Shift+W or Esc to draw again";
        config.hint.setAttribute("style", [
          "position:fixed", "left:50%", "bottom:24px", "transform:translateX(-50%)",
          "z-index:2147483647", "padding:10px 18px", "border-radius:4px",
          "background:rgba(29,127,173,0.95)", "color:#fff", "font:13px arial,sans-serif",
          "pointer-events:none", "box-shadow:0 2px 8px rgba(0,0,0,0.3)"
        ].join(';'));
        document.documentElement.appendChild(config.hint);
      }
    },
    "ignoreError": function () {
      return chrome.runtime.lastError;
    },
    "keydown": function (e) {
      if (e.key === "Escape" && config.passthrough) {
        config.interface.passthrough(false);
      }
    }
  };
  /*  */
  chrome.runtime.onMessage.addListener(config.listener);
  window.addEventListener("keydown", config.keydown, true);
  window.addEventListener("message", function (e) {
    var iframe = config.interface.current();
    if (!iframe || e.source !== iframe.contentWindow || e.origin !== config.origin) return;
    if (!e.data || e.data.wp !== "tools-ready") return;
    config.ready = true;
    config.pendingTools.splice(0).forEach(config.interface.sendTool);
  });
}
