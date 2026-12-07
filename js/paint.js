/*
  Web Paint — drawing engine and control panel.

  Ported from the "Web Paint (standalone)" design, which replaced the previous
  fabric.js implementation with a plain canvas-2D engine and a floating glass
  panel. The object model, rendering, hit testing, undo semantics and control
  layout all follow that design; what is added here is everything the design
  could only stub because it ran as a single page: extension contexts, settings
  and drawing persistence, real export/print/screenshot, and localisation.

  Objects are plain JSON so a drawing serialises with JSON.stringify:
    path   {type,id,pts:[{x,y}],color,width,opacity,shadow}
    spray  {type,id,dots:[{x,y,r}],color,opacity}
    text   {type,id,x,y,text,color,size,opacity,shadow}
    shape  {type,id,sx,sy,ex,ey,stroke,fill,sw,opacity,shadow}   type in SHAPE_TYPES
    thirds {type,id,sx,sy,ex,ey}
*/
"use strict";

var SWATCHES = ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#0a0a0a", "#ffffff"];
var SHAPE_TYPES = ["rect", "ellipse", "triangle", "line", "arrow", "hexagon"];
var BG_SWATCHES = ["#ffffff", "#0a0a0a", "#fff7d6"];
var FILLABLE = ["rect", "ellipse", "triangle", "hexagon"];

var TOOL_DEFS = [
  ["select", "arrow_selector_tool", "Select & move", "tool_select"],
  ["draw", "draw", "Pen", "tool_draw"],
  ["spray", "blur_on", "Spray", "tool_spray"],
  ["shapes", "category", "Shapes", "tool_shapes"],
  ["text", "title", "Text", "tool_text"],
  ["eraser", "ink_eraser", "Eraser", "tool_eraser"]
];

var SHAPE_DEFS = [
  ["rect", "crop_square", "Rectangle", "shape_rect"],
  ["ellipse", "circle", "Circle", "shape_ellipse"],
  ["triangle", "change_history", "Triangle", "shape_triangle"],
  ["line", "horizontal_rule", "Line", "shape_line"],
  ["arrow", "arrow_right_alt", "Arrow", "shape_arrow"],
  ["hexagon", "hexagon", "Hexagon", "shape_hexagon"]
];

var ACCENTS = {
  "Sunset": ["#f6277f", "#fcb045"],
  "Violet": ["#7c3aed", "#ec4899"],
  "Ocean": ["#06b6d4", "#3b82f6"],
  "Graphite": ["#3f3f46", "#71717a"]
};

var ACCENT_SOLID = {"Sunset": "#f6277f", "Violet": "#8b5cf6", "Ocean": "#3b82f6", "Graphite": "#71717a"};

var wp = {
  state: {
    tool: "draw", previousTool: null, shape: "rect", collapsed: false, advanced: false,
    strokeColor: "#ef4444", fillColor: "#3b82f6", noFill: true,
    textColor: "#ef4444", bgColor: null,
    size: 6, opacity: 1, strokeWidth: 4, fontSize: 32,
    shadowBlur: 0, shadowOffset: 6, sprayDensity: 28,
    zoom: 1, canUndo: false, canRedo: false, hasSel: false,
    theme: "Dark", accent: "Ocean"
  },
  objects: [], undoStack: [], redoStack: [],
  sel: null, clipboard: null, draft: null, textEdit: null,
  drawing: false, movedUndo: false, erasing: false, dragFrom: null,
  thirdsPointer: null, thirdsReturnTool: "draw",
  pan: {"x": 0, "y": 0}, uid: 1, pos: {"x": 16, "y": 16},
  dpr: 1, cw: 0, ch: 0,
  el: {}, sliders: [], swatchRefreshers: [],
  context: "webapp", origin: "",

  /* Update every swatch row in place (see buildColorGroup). */
  refreshSwatches: function () {
    wp.swatchRefreshers.forEach(function (fn) {fn()});
  },

  ignoreError: function () {
    return chrome.runtime.lastError;
  },
  isPage: function () {
    return wp.context === "page";
  },
  msg: function (key, fallback) {
    return (chrome.i18n.getMessage(key) || fallback);
  },

  /* ---- geometry and rendering (design port) --------------------------- */

  fit: function () {
    var canvas = wp.el.canvas;
    if (!canvas) return;
    var w = window.innerWidth;
    var h = window.innerHeight;
    var dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    wp.dpr = dpr;
    wp.cw = w;
    wp.ch = h;
    /*
      BUG-28: the panel has to follow the viewport. A default position computed
      before the overlay iframe had a layout is finished here, and a restored
      one is pulled back inside a viewport that has since become smaller —
      otherwise the toolbar is stranded off-screen with no way to reach it.
    */
    if (wp._needsPlacing) wp.placePanel();
    else wp.clampPanel();
    wp.renderCanvas();
  },

  /* Screen point -> drawing coordinates, undoing pan and zoom. */
  pt: function (e, clampToCanvas) {
    var r = wp.el.canvas.getBoundingClientRect();
    var x = e.clientX - r.left;
    var y = e.clientY - r.top;
    if (clampToCanvas) {
      x = Math.max(0, Math.min(r.width, x));
      y = Math.max(0, Math.min(r.height, y));
    }
    return {
      "x": (x - wp.pan.x) / wp.state.zoom,
      "y": (y - wp.pan.y) / wp.state.zoom
    };
  },

  renderCanvas: function () {
    var ctx = wp.ctx;
    if (!ctx) return;
    ctx.setTransform(wp.dpr, 0, 0, wp.dpr, 0, 0);
    ctx.clearRect(0, 0, wp.cw, wp.ch);
    ctx.save();
    ctx.translate(wp.pan.x, wp.pan.y);
    ctx.scale(wp.state.zoom, wp.state.zoom);
    if (wp.state.bgColor) {
      var z = wp.state.zoom;
      ctx.fillStyle = wp.state.bgColor;
      ctx.fillRect(-wp.pan.x / z - 20, -wp.pan.y / z - 20, wp.cw / z + 40, wp.ch / z + 40);
    }
    for (var i = 0; i < wp.objects.length; i += 1) wp.drawObject(wp.objects[i]);
    if (wp.draft) wp.drawObject(wp.draft);
    if (wp.sel) wp.drawSelection(wp.sel);
    ctx.restore();
  },

  geo: function (o) {
    var x = Math.min(o.sx, o.ex);
    var y = Math.min(o.sy, o.ey);
    var w = Math.abs(o.ex - o.sx);
    var h = Math.abs(o.ey - o.sy);
    return {"x": x, "y": y, "w": w, "h": h, "cx": x + w / 2, "cy": y + h / 2};
  },

  drawThirds: function (ctx, o) {
    var g = wp.geo(o);
    if (!g.w || !g.h) return;
    var zoom = wp.state.zoom;
    ctx.beginPath();
    for (var i = 1; i <= 2; i += 1) {
      var x = g.x + g.w * i / 3;
      var y = g.y + g.h * i / 3;
      ctx.moveTo(x, g.y);
      ctx.lineTo(x, g.y + g.h);
      ctx.moveTo(g.x, y);
      ctx.lineTo(g.x + g.w, y);
    }
    ctx.lineCap = "butt";
    ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
    ctx.lineWidth = 3 / zoom;
    ctx.stroke();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1 / zoom;
    ctx.stroke();
    if (o === wp.draft) {
      ctx.setLineDash([5 / zoom, 4 / zoom]);
      ctx.strokeRect(g.x, g.y, g.w, g.h);
    }
  },

  pathShape: function (ctx, o) {
    var g = wp.geo(o);
    var i, a, X, Y, ang, len;
    if (o.type === "rect") {
      ctx.beginPath();
      ctx.rect(g.x, g.y, g.w, g.h);
    } else if (o.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(g.cx, g.cy, g.w / 2, g.h / 2, 0, 0, Math.PI * 2);
    } else if (o.type === "triangle") {
      ctx.beginPath();
      ctx.moveTo(g.cx, g.y);
      ctx.lineTo(g.x + g.w, g.y + g.h);
      ctx.lineTo(g.x, g.y + g.h);
      ctx.closePath();
    } else if (o.type === "hexagon") {
      ctx.beginPath();
      for (i = 0; i < 6; i += 1) {
        a = Math.PI / 180 * (60 * i - 90);
        X = g.cx + g.w / 2 * Math.cos(a);
        Y = g.cy + g.h / 2 * Math.sin(a);
        if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
      }
      ctx.closePath();
    } else if (o.type === "line") {
      ctx.beginPath();
      ctx.moveTo(o.sx, o.sy);
      ctx.lineTo(o.ex, o.ey);
    } else if (o.type === "arrow") {
      ctx.beginPath();
      ctx.moveTo(o.sx, o.sy);
      ctx.lineTo(o.ex, o.ey);
      ang = Math.atan2(o.ey - o.sy, o.ex - o.sx);
      len = Math.max(12, (o.sw || 4) * 3.2);
      ctx.moveTo(o.ex, o.ey);
      ctx.lineTo(o.ex - len * Math.cos(ang - 0.42), o.ey - len * Math.sin(ang - 0.42));
      ctx.moveTo(o.ex, o.ey);
      ctx.lineTo(o.ex - len * Math.cos(ang + 0.42), o.ey - len * Math.sin(ang + 0.42));
    }
  },

  drawObject: function (o) {
    var ctx = wp.ctx;
    var p, i, xc, yc, d;
    ctx.save();
    ctx.globalAlpha = o.opacity == null ? 1 : o.opacity;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (o.shadow) {
      ctx.shadowColor = "rgba(0,0,0,.42)";
      ctx.shadowBlur = o.shadow.blur;
      ctx.shadowOffsetX = o.shadow.off;
      ctx.shadowOffsetY = o.shadow.off;
    }
    if (o.type === "path") {
      ctx.strokeStyle = o.color;
      ctx.lineWidth = o.width;
      p = o.pts;
      if (p.length === 1) {
        ctx.beginPath();
        ctx.arc(p[0].x, p[0].y, Math.max(0.5, o.width / 2), 0, Math.PI * 2);
        ctx.fillStyle = o.color;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(p[0].x, p[0].y);
        if (p.length < 3) {
          for (i = 1; i < p.length; i += 1) ctx.lineTo(p[i].x, p[i].y);
        } else {
          /* Quadratic midpoint smoothing keeps freehand strokes from looking
             like polylines at low sample rates. */
          for (i = 1; i < p.length - 1; i += 1) {
            xc = (p[i].x + p[i + 1].x) / 2;
            yc = (p[i].y + p[i + 1].y) / 2;
            ctx.quadraticCurveTo(p[i].x, p[i].y, xc, yc);
          }
          ctx.lineTo(p[p.length - 1].x, p[p.length - 1].y);
        }
        ctx.stroke();
      }
    } else if (o.type === "spray") {
      ctx.fillStyle = o.color;
      for (i = 0; i < o.dots.length; i += 1) {
        d = o.dots[i];
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (o.type === "text") {
      ctx.fillStyle = o.color;
      ctx.textBaseline = "top";
      ctx.font = "600 " + o.size + "px 'Manrope', sans-serif";
      ctx.fillText(o.text, o.x, o.y);
    } else if (o.type === "thirds") {
      wp.drawThirds(ctx, o);
    } else {
      wp.pathShape(ctx, o);
      if (o.fill) {
        ctx.fillStyle = o.fill;
        ctx.fill();
      }
      if (o.sw > 0) {
        ctx.strokeStyle = o.stroke;
        ctx.lineWidth = o.sw;
        ctx.stroke();
      }
    }
    ctx.restore();
  },

  textW: function (o) {
    var ctx = wp.ctx;
    ctx.save();
    ctx.font = "600 " + o.size + "px 'Manrope', sans-serif";
    var w = ctx.measureText(o.text || " ").width;
    ctx.restore();
    return w;
  },

  bbox: function (o) {
    var m, n, X, Y, i, pad, g;
    if (o.type === "path") {
      m = 1e9; n = 1e9; X = -1e9; Y = -1e9;
      for (i = 0; i < o.pts.length; i += 1) {
        m = Math.min(m, o.pts[i].x); n = Math.min(n, o.pts[i].y);
        X = Math.max(X, o.pts[i].x); Y = Math.max(Y, o.pts[i].y);
      }
      pad = (o.width || 2) / 2 + 2;
      return {"x": m - pad, "y": n - pad, "w": X - m + pad * 2, "h": Y - n + pad * 2};
    }
    if (o.type === "spray") {
      m = 1e9; n = 1e9; X = -1e9; Y = -1e9;
      for (i = 0; i < o.dots.length; i += 1) {
        m = Math.min(m, o.dots[i].x); n = Math.min(n, o.dots[i].y);
        X = Math.max(X, o.dots[i].x); Y = Math.max(Y, o.dots[i].y);
      }
      return {"x": m - 2, "y": n - 2, "w": X - m + 4, "h": Y - n + 4};
    }
    if (o.type === "text") {
      return {"x": o.x, "y": o.y, "w": wp.textW(o), "h": o.size * 1.08};
    }
    g = wp.geo(o);
    pad = (o.sw || 0) / 2 + 2;
    return {"x": g.x - pad, "y": g.y - pad, "w": g.w + pad * 2, "h": g.h + pad * 2};
  },

  drawSelection: function (o) {
    var ctx = wp.ctx;
    var b = wp.bbox(o);
    var z = wp.state.zoom;
    var col = ACCENT_SOLID[wp.state.accent] || "#f6277f";
    var p = 6 / z;
    var hs = 4 / z;
    var corners = [
      [b.x - p, b.y - p], [b.x + b.w + p, b.y - p],
      [b.x - p, b.y + b.h + p], [b.x + b.w + p, b.y + b.h + p]
    ];
    ctx.save();
    /* Scale the dashes and handles by 1/zoom so the marquee keeps a constant
       on-screen weight however far the canvas is zoomed. */
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = col;
    ctx.strokeRect(b.x - p, b.y - p, b.w + 2 * p, b.h + 2 * p);
    ctx.setLineDash([]);
    ctx.fillStyle = col;
    for (var i = 0; i < corners.length; i += 1) {
      ctx.fillRect(corners[i][0] - hs, corners[i][1] - hs, hs * 2, hs * 2);
    }
    ctx.restore();
  },

  hitTest: function (pt) {
    for (var i = wp.objects.length - 1; i >= 0; i -= 1) {
      var object = wp.objects[i];
      var b = wp.bbox(object);
      if (pt.x >= b.x - 6 && pt.x <= b.x + b.w + 6 && pt.y >= b.y - 6 && pt.y <= b.y + b.h + 6) {
        if (object.type !== "thirds" || wp.hitsThirds(object, pt)) return object;
      }
    }
    return null;
  },

  hitsThirds: function (o, pt) {
    var g = wp.geo(o);
    var tolerance = 6 / wp.state.zoom;
    for (var i = 1; i <= 2; i += 1) {
      var x = g.x + g.w * i / 3;
      var y = g.y + g.h * i / 3;
      if (Math.abs(pt.x - x) <= tolerance && pt.y >= g.y - tolerance && pt.y <= g.y + g.h + tolerance) return true;
      if (Math.abs(pt.y - y) <= tolerance && pt.x >= g.x - tolerance && pt.x <= g.x + g.w + tolerance) return true;
    }
    return false;
  },

  translate: function (o, dx, dy) {
    var i;
    if (o.type === "path") {
      for (i = 0; i < o.pts.length; i += 1) {o.pts[i].x += dx; o.pts[i].y += dy}
    } else if (o.type === "spray") {
      for (i = 0; i < o.dots.length; i += 1) {o.dots[i].x += dx; o.dots[i].y += dy}
    } else if (o.type === "text") {
      o.x += dx; o.y += dy;
    } else {
      o.sx += dx; o.sy += dy; o.ex += dx; o.ey += dy;
    }
  },

  /* ---- pointer interaction -------------------------------------------- */

  onDown: function (e) {
    if (wp.state.collapsed && wp.state.tool !== "thirds") return;
    e.preventDefault();
    wp.dismissOnboard();
    var s = wp.state;
    var p = wp.pt(e, s.tool === "thirds");
    if (s.tool === "thirds") {
      if (e.button !== 0 || wp.thirdsPointer !== null) return;
      wp.el.canvas.focus({"preventScroll": true});
      wp.el.canvas.setPointerCapture(e.pointerId);
      wp.thirdsPointer = e.pointerId;
      wp.drawing = true;
      wp.draft = {"type": "thirds", "id": wp.uid++, "sx": p.x, "sy": p.y, "ex": p.x, "ey": p.y};
      return;
    }
    var shadow = s.shadowBlur > 0 ? {"blur": s.shadowBlur, "off": s.shadowOffset} : null;
    /*  */
    if (s.tool === "select") {
      wp.sel = wp.hitTest(p);
      wp.movedUndo = false;
      wp.dragFrom = wp.sel ? p : null;
      wp.state.hasSel = !!wp.sel;
      if (wp.sel) wp.drawing = true;
      wp.renderCanvas();
      wp.sync();
      return;
    }
    if (s.tool === "eraser") {
      wp.drawing = true;
      wp.erasing = true;
      wp.pushUndo();
      wp.eraseAt(p);
      return;
    }
    if (s.tool === "text") {
      wp.openTextEditor(e.clientX, e.clientY, p);
      return;
    }
    wp.drawing = true;
    if (s.tool === "draw") {
      wp.draft = {
        "type": "path", "id": wp.uid++, "pts": [p],
        "color": s.strokeColor, "width": s.size, "opacity": s.opacity, "shadow": shadow
      };
    } else if (s.tool === "spray") {
      wp.draft = {
        "type": "spray", "id": wp.uid++, "dots": [],
        "color": s.strokeColor, "opacity": s.opacity
      };
      wp.sprayAt(p);
    } else if (s.tool === "shapes") {
      var line = s.shape === "line" || s.shape === "arrow";
      wp.draft = {
        "type": s.shape, "id": wp.uid++,
        "sx": p.x, "sy": p.y, "ex": p.x, "ey": p.y,
        "stroke": s.strokeColor,
        "fill": line ? null : (s.noFill ? null : s.fillColor),
        "sw": s.strokeWidth, "opacity": s.opacity, "shadow": shadow
      };
    }
    wp.renderCanvas();
  },

  onMove: function (e) {
    if (!wp.drawing) return;
    if (wp.thirdsPointer !== null && e.pointerId !== wp.thirdsPointer) return;
    var p = wp.pt(e, wp.thirdsPointer !== null);
    if (wp.state.tool === "select" && wp.sel && wp.dragFrom) {
      /* Snapshot once per drag, not once per pointer sample. */
      if (!wp.movedUndo) {
        wp.pushUndo();
        wp.movedUndo = true;
        wp.updateHist();
      }
      wp.translate(wp.sel, p.x - wp.dragFrom.x, p.y - wp.dragFrom.y);
      wp.dragFrom = p;
      wp.renderCanvas();
      return;
    }
    if (wp.erasing) {
      wp.eraseAt(p);
      return;
    }
    if (!wp.draft) return;
    if (wp.draft.type === "path") wp.draft.pts.push(p);
    else if (wp.draft.type === "spray") wp.sprayAt(p);
    else {wp.draft.ex = p.x; wp.draft.ey = p.y}
    wp.renderCanvas();
  },

  onUp: function (e) {
    if (!wp.drawing) return;
    if (wp.thirdsPointer !== null) {
      if (e.pointerId !== wp.thirdsPointer) return;
      if (e.type === "pointerup") {
        var p = wp.pt(e, true);
        var grid = wp.draft;
        grid.ex = p.x;
        grid.ey = p.y;
        var bounds = wp.geo(grid);
        if (Math.min(bounds.w, bounds.h) * wp.state.zoom >= 5) wp.commit(grid);
      }
      wp.setTool(wp.thirdsReturnTool);
      return;
    }
    wp.drawing = false;
    if (wp.erasing) {
      wp.erasing = false;
      wp.updateHist();
      wp.autosave();
      return;
    }
    if (wp.state.tool === "select") {
      wp.dragFrom = null;
      wp.renderCanvas();
      if (wp.movedUndo) wp.autosave();
      return;
    }
    if (wp.draft) {
      var d = wp.draft;
      /* A click with no drag should not leave an invisible zero-size shape. */
      if (SHAPE_TYPES.indexOf(d.type) !== -1 && Math.abs(d.ex - d.sx) < 3 && Math.abs(d.ey - d.sy) < 3) {
        wp.draft = null;
        wp.renderCanvas();
        return;
      }
      wp.commit(d);
    }
  },

  sprayAt: function (p) {
    var s = wp.state;
    var n = Math.max(2, Math.round(s.sprayDensity / 6));
    for (var i = 0; i < n; i += 1) {
      var a = Math.random() * Math.PI * 2;
      var r = Math.random() * s.size / 2;
      wp.draft.dots.push({
        "x": p.x + Math.cos(a) * r,
        "y": p.y + Math.sin(a) * r,
        "r": 0.5 + Math.random() * 1.6
      });
    }
  },

  eraseAt: function (p) {
    var h = wp.hitTest(p);
    if (!h) return;
    var i = wp.objects.indexOf(h);
    if (i >= 0) {
      wp.objects.splice(i, 1);
      wp.renderCanvas();
    }
  },

  commit: function (o) {
    wp.pushUndo();
    wp.objects.push(o);
    wp.draft = null;
    wp.updateHist();
    wp.renderCanvas();
    wp.autosave();
  },

  /* ---- history --------------------------------------------------------- */

  serial: function () {
    return {"o": wp.objects, "bg": wp.state.bgColor};
  },

  /* Snapshot the state *before* a change; redo is invalidated by new work. */
  pushUndo: function () {
    wp.undoStack.push(JSON.stringify(wp.serial()));
    if (wp.undoStack.length > 80) wp.undoStack.shift();
    wp.redoStack = [];
  },

  updateHist: function () {
    wp.state.canUndo = wp.undoStack.length > 0;
    wp.state.canRedo = wp.redoStack.length > 0;
    wp.state.hasSel = !!wp.sel;
    wp.sync();
  },

  undo: function () {
    if (!wp.undoStack.length) return;
    wp.redoStack.push(JSON.stringify(wp.serial()));
    var s = JSON.parse(wp.undoStack.pop());
    wp.objects = s.o;
    wp.sel = null;
    wp.state.bgColor = s.bg;
    wp.state.hasSel = false;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
  },

  redo: function () {
    if (!wp.redoStack.length) return;
    wp.undoStack.push(JSON.stringify(wp.serial()));
    var s = JSON.parse(wp.redoStack.pop());
    wp.objects = s.o;
    wp.sel = null;
    wp.state.bgColor = s.bg;
    wp.state.hasSel = false;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
  },

  clearAll: function () {
    if (!wp.objects.length && !wp.state.bgColor) {
      wp.toast(wp.msg("msg_nothing_clear", "Nothing to clear"));
      return;
    }
    wp.pushUndo();
    wp.objects = [];
    wp.sel = null;
    wp.state.hasSel = false;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
    wp.toast(wp.msg("msg_cleared", "Canvas cleared"));
  },

  /* ---- tools and settings ---------------------------------------------- */

  setTool: function (name) {
    var current = wp.state.tool === "thirds" ? wp.thirdsReturnTool : wp.state.tool;
    if (name === "thirds") wp.thirdsReturnTool = current;
    else if (name !== current) wp.state.previousTool = current;
    if (name !== "thirds" && wp.thirdsPointer !== null) {
      var pointerId = wp.thirdsPointer;
      wp.thirdsPointer = null;
      wp.draft = null;
      wp.drawing = false;
      if (wp.el.canvas.hasPointerCapture(pointerId)) wp.el.canvas.releasePointerCapture(pointerId);
    } else if (wp.drawing && wp.state.tool !== "thirds") {
      wp.onUp();
    }
    wp.state.tool = name;
    if (name !== "select") {
      wp.sel = null;
      wp.state.hasSel = false;
    }
    wp.commitTextEditor();
    wp.updateCursor(name);
    wp.renderCanvas();
    wp.dismissOnboard();
    wp.saveSettings();
    /* Each tool owns a different set of colour groups and sliders, so the
       tool-dependent sections have to be rebuilt, not just re-synced. */
    wp.rebuild();
  },

  toggleThirds: function () {
    wp.setTool(wp.state.tool === "thirds" ? wp.thirdsReturnTool : "thirds");
  },

  useToolCommand: function (command) {
    if (command === "frame-thirds") {
      wp.state.collapsed = false;
      wp.toggleThirds();
    } else if (command === "toggle-pen-shape") {
      wp.state.collapsed = false;
      var activeTool = wp.state.tool === "thirds" ? wp.thirdsReturnTool : wp.state.tool;
      wp.setTool(activeTool === "draw" ? "shapes" : "draw");
    } else {
      return;
    }
    wp.el.canvas.focus({"preventScroll": true});
  },

  setShape: function (t) {
    wp.state.shape = t;
    wp.setTool("shapes");
  },

  updateCursor: function (tool) {
    if (!wp.el.canvas) return;
    var map = {
      "select": "default", "draw": "crosshair", "spray": "crosshair",
      "shapes": "crosshair", "text": "text", "eraser": "crosshair", "thirds": "crosshair"
    };
    wp.el.canvas.style.cursor = map[tool] || "default";
  },

  /* Recolouring also repaints the current selection, matching the design. */
  setColor: function (key, hex) {
    wp.state[key] = hex;
    var o = wp.sel;
    if (o) {
      if (key === "strokeColor") {
        if (o.type === "path" || o.type === "spray" || o.type === "text") o.color = hex;
        else o.stroke = hex;
      } else if (key === "fillColor") {
        if (FILLABLE.indexOf(o.type) !== -1) o.fill = hex;
      } else if (key === "textColor" && o.type === "text") {
        o.color = hex;
      }
      wp.renderCanvas();
      wp.autosave();
    }
    wp.saveSettings();
    wp.refreshSwatches();
    wp.sync();
  },

  toggleNoFill: function () {
    wp.state.noFill = !wp.state.noFill;
    var o = wp.sel;
    if (o && FILLABLE.indexOf(o.type) !== -1) {
      o.fill = wp.state.noFill ? null : wp.state.fillColor;
      wp.renderCanvas();
      wp.autosave();
    }
    wp.saveSettings();
    wp.refreshSwatches();
    wp.sync();
  },

  setBg: function (hex) {
    wp.pushUndo();
    wp.state.bgColor = hex;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
    wp.refreshSwatches();
  },

  setSlider: function (key, v) {
    wp.state[key] = v;
    var o = wp.sel;
    if (o) {
      var changed = false;
      if (key === "opacity") {o.opacity = v; changed = true}
      else if (key === "size" && o.type === "path") {o.width = v; changed = true}
      else if (key === "strokeWidth" && SHAPE_TYPES.indexOf(o.type) !== -1) {o.sw = v; changed = true}
      else if (key === "fontSize" && o.type === "text") {o.size = v; changed = true}
      if (changed) {
        wp.renderCanvas();
        wp.autosave();
      }
    }
    wp.saveSettings();
  },

  /* ---- zoom ------------------------------------------------------------ */

  zoomTo: function (z) {
    z = Math.min(4, Math.max(0.25, z));
    var cx = wp.cw / 2;
    var cy = wp.ch / 2;
    /* Keep the viewport centre pinned while the scale changes. */
    var wx = (cx - wp.pan.x) / wp.state.zoom;
    var wy = (cy - wp.pan.y) / wp.state.zoom;
    wp.pan = {"x": cx - wx * z, "y": cy - wy * z};
    wp.state.zoom = z;
    wp.renderCanvas();
    wp.sync();
  },
  zoomIn: function () {wp.zoomTo(wp.state.zoom * 1.25)},
  zoomOut: function () {wp.zoomTo(wp.state.zoom / 1.25)},
  resetZoom: function () {
    wp.pan = {"x": 0, "y": 0};
    wp.state.zoom = 1;
    wp.renderCanvas();
    wp.sync();
  },

  /* ---- selection actions ------------------------------------------------ */

  duplicateSel: function () {
    if (!wp.sel) return;
    var c = JSON.parse(JSON.stringify(wp.sel));
    c.id = wp.uid++;
    wp.translate(c, 18, 18);
    wp.pushUndo();
    wp.objects.push(c);
    wp.sel = c;
    wp.state.hasSel = true;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
  },

  deleteSel: function () {
    if (!wp.sel) return;
    wp.pushUndo();
    var i = wp.objects.indexOf(wp.sel);
    if (i >= 0) wp.objects.splice(i, 1);
    wp.sel = null;
    wp.state.hasSel = false;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
  },

  copySel: function () {
    if (wp.sel) wp.clipboard = JSON.parse(JSON.stringify(wp.sel));
  },

  pasteSel: function () {
    if (!wp.clipboard) return;
    var c = JSON.parse(JSON.stringify(wp.clipboard));
    c.id = wp.uid++;
    wp.translate(c, 20, 20);
    wp.pushUndo();
    wp.objects.push(c);
    wp.sel = c;
    wp.state.hasSel = true;
    wp.renderCanvas();
    wp.updateHist();
    wp.autosave();
  },

  /* ---- keyboard --------------------------------------------------------- */

  onKey: function (e) {
    var k = (e.key || "").toLowerCase();
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.isComposing && /^[zdstpr]$/.test(k)) {
      if (k === "s" && !wp.isPage()) return;
      e.preventDefault();
      if (e.repeat) return;
      if (k === "z") wp.undo();
      else if (k === "d") wp.clearAll();
      else if (k === "s") wp.screenshot();
      else {
        var tool = k === "t" ? "text" : k === "p" ? "draw" : wp.state.previousTool;
        if (tool) {
          wp.state.collapsed = false;
          wp.setTool(tool);
          wp.el.canvas.focus({"preventScroll": true});
        }
      }
      return;
    }
    if (wp.textEdit) return;
    var target = e.target;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
      return;
    }
    var m = e.metaKey || e.ctrlKey;
    if ((e.key === "Delete" || e.key === "Backspace") && wp.sel) {
      e.preventDefault();
      wp.deleteSel();
    } else if (m && k === "z") {
      e.preventDefault();
      if (e.shiftKey) wp.redo(); else wp.undo();
    } else if (m && k === "y") {
      e.preventDefault();
      wp.redo();
    } else if (m && k === "c") {
      wp.copySel();
    } else if (m && k === "v") {
      wp.pasteSel();
    } else if (m && k === "s") {
      e.preventDefault();
      wp.saveDrawing();
    } else if (m && k === "e") {
      e.preventDefault();
      wp.savePng();
    } else if (e.key === "Escape") {
      /* Escape steps back out: drop the selection first, then close the
         overlay if there was nothing selected to drop. */
      if (wp._passthrough) {
        chrome.runtime.sendMessage({"action": "passthrough", "state": false}, wp.ignoreError);
      } else if (wp.state.tool === "thirds") {
        e.preventDefault();
        wp.setTool(wp.thirdsReturnTool);
      } else if (wp.sel) {
        wp.sel = null;
        wp.state.hasSel = false;
        wp.renderCanvas();
        wp.sync();
      } else if (wp.isPage()) {
        chrome.runtime.sendMessage({"action": "close"}, wp.ignoreError);
      }
    }
  },

  /* ---- text tool -------------------------------------------------------- */

  openTextEditor: function (clientX, clientY, worldPt) {
    wp.commitTextEditor();
    var s = wp.state;
    var input = document.createElement("input");
    input.type = "text";
    input.className = "wp-textedit";
    input.placeholder = wp.msg("text_placeholder", "Type…");
    input.style.left = clientX + "px";
    input.style.top = clientY + "px";
    input.style.fontSize = (s.fontSize * s.zoom) + "px";
    input.style.color = s.textColor;
    document.querySelector(".wp-root").appendChild(input);
    wp.textEdit = {"input": input, "wx": worldPt.x, "wy": worldPt.y};
    input.focus();
    /*  */
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        wp.commitTextEditor();
      } else if (e.key === "Escape") {
        e.preventDefault();
        wp.cancelTextEditor();
      }
      e.stopPropagation();
    });
    input.addEventListener("blur", function () {wp.commitTextEditor()});
  },

  commitTextEditor: function () {
    var te = wp.textEdit;
    if (!te) return;
    wp.textEdit = null;
    var value = (te.input.value || "").trim();
    te.input.remove();
    if (!value) return;
    var s = wp.state;
    wp.commit({
      "type": "text", "id": wp.uid++,
      "x": te.wx, "y": te.wy, "text": value,
      "color": s.textColor, "size": s.fontSize, "opacity": s.opacity,
      "shadow": s.shadowBlur > 0 ? {"blur": s.shadowBlur, "off": s.shadowOffset} : null
    });
  },

  cancelTextEditor: function () {
    if (!wp.textEdit) return;
    wp.textEdit.input.remove();
    wp.textEdit = null;
  },

  /* ---- panel chrome ----------------------------------------------------- */

  headerDown: function (e) {
    if (e.target.closest("button")) return;
    e.preventDefault();
    var sx = e.clientX;
    var sy = e.clientY;
    var ox = wp.pos.x;
    var oy = wp.pos.y;
    var move = function (ev) {
      wp.pos = {"x": ox + ev.clientX - sx, "y": oy + ev.clientY - sy};
      /* Containment lives in one place, so a drag can never park the panel
         where the next session cannot find it. */
      wp.clampPanel();
    };
    var up = function () {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      wp.saveSettings();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  },

  /* Default seat: top-right, out of the way of most page content. */
  placePanel: function () {
    var panel = wp.el.panel;
    if (!panel) return;
    var vw = window.innerWidth;
    /*
      The overlay iframe is sometimes still unlaid-out on the first frame, and
      measuring against that would seat the panel at 0,0 — which the first
      autosave then persists for good, because a stored panel.x stops this
      function from ever running again. Wait for the layout instead (see fit).
    */
    if (!vw) {
      wp._needsPlacing = true;
      return;
    }
    wp._needsPlacing = false;
    var m = 16;
    wp.pos = {"x": Math.max(m, vw - (panel.offsetWidth || 302) - m), "y": m};
    wp.applyPos();
  },

  applyPos: function () {
    if (!wp.el.panel) return;
    wp.el.panel.style.left = wp.pos.x + "px";
    wp.el.panel.style.top = wp.pos.y + "px";
  },

  /*
    Hold the panel inside the viewport and report whether it had to move. A
    position saved in a wider window — or measured before the overlay had a
    layout — would otherwise sit outside every later viewport, and nothing in
    the UI could bring it back.
  */
  clampPanel: function () {
    var panel = wp.el.panel;
    if (!panel) return false;
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    if (!vw || !vh) return false;
    var x = Math.min(Math.max(0, wp.pos.x), Math.max(0, vw - (panel.offsetWidth || 302)));
    var y = Math.min(Math.max(0, wp.pos.y), Math.max(0, vh - (panel.offsetHeight || 64)));
    var moved = x !== wp.pos.x || y !== wp.pos.y;
    wp.pos = {"x": x, "y": y};
    wp.applyPos();
    return moved;
  },

  /*
    F-21: the toolbar button asks for this before it takes the overlay down, so
    a minimised or off-screen toolbar is brought back rather than the drawing
    being wiped. Returns false when the toolbar was already in plain sight,
    which is the click that really does mean "turn the overlay off".
  */
  summon: function () {
    var found = false;
    if (wp.state.collapsed) {
      wp.state.collapsed = false;
      found = true;
    }
    if (wp.clampPanel()) found = true;
    if (found) {
      wp.sync();
      wp.saveSettings();
    }
    return found;
  },

  toggleCollapse: function () {
    wp.state.collapsed = !wp.state.collapsed;
    wp.saveSettings();
    wp.sync();
  },

  toggleAdvanced: function () {
    wp.state.advanced = !wp.state.advanced;
    wp.saveSettings();
    wp.sync();
  },

  dismissOnboard: function () {
    if (wp.el.onboard.classList.contains("hidden")) return;
    wp.el.onboard.classList.add("hidden");
    wp.settings["onboard.seen"] = true;
    wp.saveSettings();
  },

  toast: function (message) {
    wp.el.toastText.textContent = message;
    wp.el.toast.classList.remove("hidden");
    /* Restart the CSS animation rather than waiting for the old one out. */
    wp.el.toast.style.animation = "none";
    void wp.el.toast.offsetWidth;
    wp.el.toast.style.animation = "";
    window.clearTimeout(wp._toastTimer);
    wp._toastTimer = window.setTimeout(function () {
      wp.el.toast.classList.add("hidden");
    }, 2200);
  },

  applyTheme: function () {
    var root = document.querySelector(".wp-root");
    var set = function (k, v) {root.style.setProperty(k, v)};
    if (wp.state.theme === "Light") {
      set("--panel", "rgba(255,255,255,.92)");
      set("--panel2", "#ffffff");
      set("--elev", "rgba(0,0,0,.045)");
      set("--elev2", "rgba(0,0,0,.085)");
      set("--bd", "rgba(0,0,0,.09)");
      set("--bd2", "rgba(0,0,0,.17)");
      set("--tx", "#18181b");
      set("--txd", "#52525b");
      set("--txf", "#9ca3af");
      set("--sh", "0 16px 50px rgba(0,0,0,.18),0 2px 10px rgba(0,0,0,.08)");
    } else {
      set("--panel", "rgba(20,20,23,.9)");
      set("--panel2", "#141417");
      set("--elev", "rgba(255,255,255,.055)");
      set("--elev2", "rgba(255,255,255,.1)");
      set("--bd", "rgba(255,255,255,.1)");
      set("--bd2", "rgba(255,255,255,.17)");
      set("--tx", "#f4f4f5");
      set("--txd", "#a1a1aa");
      set("--txf", "#71717a");
      set("--sh", "0 18px 55px rgba(0,0,0,.5),0 3px 12px rgba(0,0,0,.35)");
    }
    var a = ACCENTS[wp.state.accent] || ACCENTS.Sunset;
    set("--acc1", a[0]);
    set("--acc2", a[1]);
    set("--accs", ACCENT_SOLID[wp.state.accent] || a[0]);
    set("--acc", "linear-gradient(135deg," + a[0] + "," + a[1] + ")");
  },

  /* ---- output ----------------------------------------------------------- */

  stamp: function () {
    var d = new Date();
    var p = function (n) {return (n < 10 ? "0" : "") + n};
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  },

  download: function (url, filename) {
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    window.setTimeout(function () {a.remove()}, 1000);
  },

  savePng: function () {
    var hadSel = wp.sel;
    wp.sel = null;
    wp.renderCanvas();
    try {
      var url = wp.el.canvas.toDataURL("image/png");
      wp.download(url, "web-paint-" + wp.stamp() + ".png");
      wp.toast(wp.msg("msg_exported", "Saved drawing as PNG"));
    } catch (e) {
      wp.toast(wp.msg("msg_export_error", "Could not export the drawing"));
    }
    wp.sel = hadSel;
    wp.renderCanvas();
  },

  printIt: function () {
    if (wp.isPage()) chrome.runtime.sendMessage({"action": "print"}, wp.ignoreError);
    else window.print();
  },

  /* ---- persistence ------------------------------------------------------ */

  SETTINGS_KEY: "wp.settings",
  DRAWINGS_KEY: "wp.drawings",
  MAX_DRAWINGS: 30,
  settings: {},
  drawings: {},

  drawingKey: function () {
    return wp.isPage() && wp.origin ? "site:" + wp.origin : "scratch";
  },

  saveSettings: function () {
    var s = wp.state;
    var keep = [
      "shape", "previousTool", "collapsed", "advanced", "strokeColor", "fillColor",
      "noFill", "textColor", "size", "opacity", "strokeWidth", "fontSize",
      "shadowBlur", "shadowOffset", "sprayDensity", "theme", "accent"
    ];
    keep.forEach(function (k) {wp.settings[k] = s[k]});
    if (s.tool !== "thirds") wp.settings.tool = s.tool;
    /*
      Only a position measured against a real viewport is worth keeping. The
      first autosave happens on the first stroke (dismissOnboard), so a value
      captured before the overlay had a layout would be inherited by every
      later session — placePanel only runs while panel.x is unset.
    */
    if (window.innerWidth && window.innerHeight) {
      wp.settings["panel.x"] = wp.pos.x;
      wp.settings["panel.y"] = wp.pos.y;
    }
    window.clearTimeout(wp._settingsTimer);
    wp._settingsTimer = window.setTimeout(function () {
      var payload = {};
      payload[wp.SETTINGS_KEY] = wp.settings;
      chrome.storage.local.set(payload, wp.ignoreError);
    }, 250);
  },

  autosave: function () {
    wp.drawings[wp.drawingKey()] = {
      "objects": wp.objects,
      "bg": wp.state.bgColor,
      "updated": Date.now()
    };
    /* Keep per-site drawings from growing without bound. */
    var keys = Object.keys(wp.drawings);
    if (keys.length > wp.MAX_DRAWINGS) {
      keys.sort(function (a, b) {
        return (wp.drawings[a].updated || 0) - (wp.drawings[b].updated || 0);
      });
      keys.slice(0, keys.length - wp.MAX_DRAWINGS).forEach(function (k) {
        if (k !== "scratch") delete wp.drawings[k];
      });
    }
    window.clearTimeout(wp._drawTimer);
    wp._drawTimer = window.setTimeout(function () {
      var payload = {};
      payload[wp.DRAWINGS_KEY] = wp.drawings;
      chrome.storage.local.set(payload, wp.ignoreError);
    }, 500);
  },

  saveDrawing: function () {
    wp.autosave();
    wp.toast(wp.msg("msg_saved", "Drawing saved for later"));
  },

  restoreDrawing: function () {
    var entry = wp.drawings[wp.drawingKey()];
    if (!entry || !entry.objects || !entry.objects.length) return;
    try {
      wp.objects = entry.objects;
      wp.state.bgColor = entry.bg || null;
      /* Ids must not collide with anything drawn from here on. */
      wp.objects.forEach(function (o) {
        if (typeof o.id === "number" && o.id >= wp.uid) wp.uid = o.id + 1;
      });
    } catch (e) {
      wp.objects = [];
    }
  },

  load: function (callback) {
    chrome.storage.local.get(null, function (all) {
      all = all || {};
      wp.settings = all[wp.SETTINGS_KEY] || {};
      wp.drawings = all[wp.DRAWINGS_KEY] || {};
      Object.keys(wp.settings).forEach(function (k) {
        if (k in wp.state) wp.state[k] = wp.settings[k];
      });
      if (typeof wp.settings["panel.x"] === "number") {
        wp.pos = {"x": wp.settings["panel.x"], "y": wp.settings["panel.y"]};
      }
      callback();
    });
  }
};

/* ======================================================================== */
/* Panel rendering                                                          */
/* ======================================================================== */

var icon = function (name) {
  var span = document.createElement("span");
  span.className = "ms";
  span.textContent = name;
  return span;
};

wp.buildTools = function () {
  wp.el.tools.textContent = "";
  TOOL_DEFS.forEach(function (def) {
    var button = document.createElement("button");
    button.className = "wp-tool";
    button.dataset.tool = def[0];
    button.title = wp.msg(def[3], def[2]);
    button.setAttribute("aria-label", button.title);
    var shortcut = {"draw": "Alt+P", "text": "Alt+T"}[def[0]];
    if (shortcut) {
      button.title += " (" + shortcut + ")";
      button.setAttribute("aria-keyshortcuts", shortcut);
    }
    button.appendChild(icon(def[1]));
    button.addEventListener("click", function () {wp.setTool(def[0])});
    wp.el.tools.appendChild(button);
  });
};

wp.buildShapes = function () {
  wp.el.shapes.textContent = "";
  SHAPE_DEFS.forEach(function (def) {
    var button = document.createElement("button");
    button.className = "wp-shape";
    button.dataset.shape = def[0];
    button.title = wp.msg(def[3], def[2]);
    button.setAttribute("aria-label", button.title);
    button.appendChild(icon(def[1]));
    button.addEventListener("click", function () {wp.setShape(def[0])});
    wp.el.shapes.appendChild(button);
  });
};

/*
  One labelled row of colour swatches plus a native colour input.

  Selection state is refreshed through a registered updater rather than by
  rebuilding the row: <input type="color"> streams input events while the OS
  picker is open, and replacing the element mid-drag would close it.
*/
wp.buildColorGroup = function (spec) {
  var group = document.createElement("div");
  group.className = "wp-group";
  /*  */
  var label = document.createElement("span");
  label.className = "wp-label";
  label.textContent = spec.label;
  group.appendChild(label);
  /*  */
  var row = document.createElement("div");
  row.className = "wp-swatches";
  group.appendChild(row);
  /*  */
  var none = null;
  if (spec.fill) {
    none = document.createElement("button");
    none.className = "wp-nofill";
    none.title = wp.msg("title_nofill", "No fill");
    none.appendChild(icon("block"));
    none.addEventListener("click", wp.toggleNoFill);
    row.appendChild(none);
  }
  /*  */
  var swatches = SWATCHES.map(function (hex) {
    var sw = document.createElement("button");
    sw.className = "wp-sw";
    sw.style.background = hex;
    sw.title = hex;
    sw.addEventListener("click", function () {wp.setColor(spec.key, hex)});
    row.appendChild(sw);
    return {"hex": hex, "node": sw};
  });
  /*  */
  var custom = document.createElement("label");
  custom.className = "wp-custom";
  custom.title = wp.msg("title_custom_color", "Custom color");
  custom.appendChild(icon("add"));
  var input = document.createElement("input");
  input.type = "color";
  input.value = spec.value;
  input.addEventListener("input", function () {wp.setColor(spec.key, this.value)});
  custom.appendChild(input);
  row.appendChild(custom);
  /*  */
  var refresh = function () {
    var value = String(wp.state[spec.key] || "").toLowerCase();
    swatches.forEach(function (s) {
      s.node.classList.toggle("sel", s.hex.toLowerCase() === value);
    });
    custom.style.background = wp.state[spec.key];
    if (none) none.classList.toggle("on", wp.state.noFill);
  };
  refresh();
  wp.swatchRefreshers.push(refresh);
  return group;
};

wp.buildColors = function () {
  var host = wp.el.colors;
  host.textContent = "";
  var s = wp.state;
  var specs = [];
  if (s.tool === "draw" || s.tool === "spray") {
    specs = [{"key": "strokeColor", "label": wp.msg("text_color", "Color"), "value": s.strokeColor}];
  } else if (s.tool === "shapes") {
    specs = [
      {"key": "strokeColor", "label": wp.msg("text_4", "Stroke"), "value": s.strokeColor},
      {"key": "fillColor", "label": wp.msg("text_2", "Fill"), "value": s.fillColor, "fill": true}
    ];
  } else if (s.tool === "text") {
    specs = [{"key": "textColor", "label": wp.msg("text_textcolor", "Text color"), "value": s.textColor}];
  }
  host.style.display = specs.length ? "flex" : "none";
  host.style.flexDirection = "column";
  host.style.gap = "12px";
  specs.forEach(function (spec) {host.appendChild(wp.buildColorGroup(spec))});
};

/*
  Sliders are custom rather than <input type=range> because the design draws a
  gradient-filled track with its own knob. Dragging is tracked on window so a
  fast drag cannot escape the 6px-tall track.
*/
wp.buildSlider = function (cfg) {
  var row = document.createElement("div");
  row.className = "wp-srow";
  /*  */
  var label = document.createElement("span");
  label.className = "wp-slabel";
  label.textContent = cfg.label;
  row.appendChild(label);
  /*  */
  var track = document.createElement("div");
  track.className = "wp-track";
  track.setAttribute("role", "slider");
  track.setAttribute("tabindex", "0");
  track.setAttribute("aria-label", cfg.label);
  var fill = document.createElement("div");
  fill.className = "wp-fill";
  var knob = document.createElement("div");
  knob.className = "wp-knob";
  track.appendChild(fill);
  track.appendChild(knob);
  row.appendChild(track);
  /*  */
  var value = document.createElement("span");
  value.className = "wp-val";
  row.appendChild(value);
  /*  */
  var paint = function () {
    var v = wp.state[cfg.key];
    var pct = (v - cfg.min) / (cfg.max - cfg.min) * 100;
    pct = Math.min(100, Math.max(0, pct));
    fill.style.width = pct + "%";
    knob.style.left = pct + "%";
    value.textContent = cfg.format(v);
    track.setAttribute("aria-valuenow", String(v));
  };
  /*  */
  var setFromX = function (clientX) {
    var rect = track.getBoundingClientRect();
    var pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    var v = cfg.min + pct * (cfg.max - cfg.min);
    v = cfg.step >= 1 ? Math.round(v) : Math.round(v / cfg.step) * cfg.step;
    /* Floating point steps such as 0.01 need rounding back to a clean value. */
    if (cfg.step < 1) v = Math.round(v * 1000) / 1000;
    wp.setSlider(cfg.key, v);
    paint();
  };
  /*  */
  track.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    setFromX(e.clientX);
    var move = function (ev) {setFromX(ev.clientX)};
    var up = function () {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  track.addEventListener("keydown", function (e) {
    var delta = 0;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") delta = cfg.step;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") delta = -cfg.step;
    if (!delta) return;
    e.preventDefault();
    var v = Math.min(cfg.max, Math.max(cfg.min, wp.state[cfg.key] + delta));
    if (cfg.step < 1) v = Math.round(v * 1000) / 1000;
    wp.setSlider(cfg.key, v);
    paint();
  });
  /*  */
  paint();
  wp.sliders.push({"cfg": cfg, "paint": paint});
  return row;
};

var pctFormat = function (v) {return Math.round(v * 100) + "%"};
var pxFormat = function (v) {return Math.round(v) + " px"};
var numFormat = function (v) {return String(Math.round(v))};

wp.sliderSpecs = function () {
  var s = wp.state;
  if (s.tool === "draw") {
    return [
      {"key": "size", "label": wp.msg("text_size", "Size"), "min": 1, "max": 80, "step": 1, "format": pxFormat},
      {"key": "opacity", "label": wp.msg("text_opacity", "Opacity"), "min": 0.05, "max": 1, "step": 0.01, "format": pctFormat}
    ];
  }
  if (s.tool === "spray") {
    return [
      {"key": "size", "label": wp.msg("text_spread", "Spread"), "min": 4, "max": 90, "step": 1, "format": pxFormat},
      {"key": "sprayDensity", "label": wp.msg("text_density", "Density"), "min": 4, "max": 80, "step": 1, "format": numFormat},
      {"key": "opacity", "label": wp.msg("text_opacity", "Opacity"), "min": 0.05, "max": 1, "step": 0.01, "format": pctFormat}
    ];
  }
  if (s.tool === "shapes") {
    return [
      /* text_4 is "Stroke" and is already translated everywhere; the old
         text_7 ("Stroke width") would overflow this 56px label column. */
      {"key": "strokeWidth", "label": wp.msg("text_4", "Stroke"), "min": 0, "max": 40, "step": 1, "format": pxFormat},
      {"key": "opacity", "label": wp.msg("text_opacity", "Opacity"), "min": 0.05, "max": 1, "step": 0.01, "format": pctFormat}
    ];
  }
  if (s.tool === "text") {
    return [
      {"key": "fontSize", "label": wp.msg("text_size", "Size"), "min": 10, "max": 120, "step": 1, "format": pxFormat},
      {"key": "opacity", "label": wp.msg("text_opacity", "Opacity"), "min": 0.05, "max": 1, "step": 0.01, "format": pctFormat}
    ];
  }
  return [];
};

wp.buildSliders = function () {
  wp.sliders = [];
  var host = wp.el.sliders;
  host.textContent = "";
  host.style.display = "flex";
  host.style.flexDirection = "column";
  host.style.gap = "11px";
  wp.sliderSpecs().forEach(function (cfg) {host.appendChild(wp.buildSlider(cfg))});
  /*  */
  var adv = wp.el.advSliders;
  adv.textContent = "";
  adv.style.display = "flex";
  adv.style.flexDirection = "column";
  adv.style.gap = "11px";
  if (["draw", "shapes", "text"].indexOf(wp.state.tool) !== -1) {
    [
      {"key": "shadowBlur", "label": wp.msg("text_5", "Shadow"), "min": 0, "max": 40, "step": 1, "format": pxFormat},
      {"key": "shadowOffset", "label": wp.msg("text_offset", "Offset"), "min": 0, "max": 40, "step": 1, "format": pxFormat}
    ].forEach(function (cfg) {adv.appendChild(wp.buildSlider(cfg))});
  }
};

wp.buildBgSwatches = function () {
  var host = wp.el.bgSwatches;
  host.textContent = "";
  /*  */
  var none = document.createElement("button");
  none.className = "wp-nofill";
  none.title = wp.msg("title_transparent", "Transparent");
  none.appendChild(icon("block"));
  none.addEventListener("click", function () {wp.setBg(null)});
  host.appendChild(none);
  /*  */
  var swatches = BG_SWATCHES.map(function (hex) {
    var sw = document.createElement("button");
    sw.className = "wp-sw";
    sw.style.background = hex;
    sw.title = hex;
    sw.addEventListener("click", function () {wp.setBg(hex)});
    host.appendChild(sw);
    return {"hex": hex, "node": sw};
  });
  /*  */
  var custom = document.createElement("label");
  custom.className = "wp-custom";
  custom.title = wp.msg("title_custom_bg", "Custom background");
  custom.appendChild(icon("add"));
  var input = document.createElement("input");
  input.type = "color";
  input.value = wp.state.bgColor || "#ffffff";
  input.addEventListener("input", function () {wp.setBg(this.value)});
  custom.appendChild(input);
  host.appendChild(custom);
  /*  */
  var refresh = function () {
    var value = String(wp.state.bgColor || "").toLowerCase();
    swatches.forEach(function (s) {
      s.node.classList.toggle("sel", s.hex.toLowerCase() === value);
    });
    /* "Transparent" is itself a choice, so it lights up when no colour is set. */
    none.classList.toggle("on", !wp.state.bgColor);
    custom.style.background = wp.state.bgColor || "#ffffff";
  };
  refresh();
  wp.swatchRefreshers.push(refresh);
};

/* Reconciles every part of the panel that depends on state. */
wp.sync = function () {
  var s = wp.state;
  var e = wp.el;
  var toggle = function (node, on) {node.classList.toggle("hidden", !on)};
  /*  */
  toggle(e.pill, s.collapsed);
  toggle(e.card, !s.collapsed);
  /*  */
  [...e.tools.children].forEach(function (b) {
    b.classList.toggle("sel", b.dataset.tool === s.tool);
    b.setAttribute("aria-pressed", b.dataset.tool === s.tool ? "true" : "false");
  });
  [...e.shapes.children].forEach(function (b) {
    b.classList.toggle("sel", b.dataset.shape === s.shape);
    b.setAttribute("aria-pressed", b.dataset.shape === s.shape ? "true" : "false");
  });
  toggle(e.shapes, s.tool === "shapes");
  /*  */
  toggle(e.selact, s.tool === "select" && s.hasSel);
  toggle(e.hintSel, s.tool === "select" && !s.hasSel);
  toggle(e.hintEraser, s.tool === "eraser");
  toggle(e.hintThirds, s.tool === "thirds");
  e.thirds.setAttribute("aria-pressed", String(s.tool === "thirds"));
  /*  */
  var advShow = ["draw", "spray", "shapes", "text"].indexOf(s.tool) !== -1;
  toggle(e.advBtn, advShow);
  toggle(e.adv, s.advanced && advShow);
  e.caret.textContent = s.advanced ? "expand_less" : "expand_more";
  toggle(e.advSliders, ["draw", "shapes", "text"].indexOf(s.tool) !== -1);
  /*  */
  e.undo.classList.toggle("off", !s.canUndo);
  e.redo.classList.toggle("off", !s.canRedo);
  e.zoomLabel.textContent = Math.round(s.zoom * 100) + "%";
  /*  */
  wp.sliders.forEach(function (sl) {sl.paint()});
};

/*
  Rebuilds the tool-dependent sections, then syncs everything else. Called
  whenever the active tool changes, because each tool owns a different set of
  colour groups and sliders.
*/
wp.rebuild = function () {
  wp.swatchRefreshers = [];
  wp.buildColors();
  wp.buildSliders();
  wp.buildBgSwatches();
  wp.sync();
};

/* ======================================================================== */
/* Start-up                                                                 */
/* ======================================================================== */

var start = function () {
  var byId = function (id) {return document.getElementById(id)};
  wp.el = {
    canvas: byId("wp-canvas"),
    panel: byId("wp-panel"),
    pill: byId("wp-pill"),
    card: byId("wp-card"),
    head: byId("wp-head"),
    tools: byId("wp-tools"),
    shapes: byId("wp-shapes"),
    colors: byId("wp-colors"),
    sliders: byId("wp-sliders"),
    advBtn: byId("wp-advbtn"),
    adv: byId("wp-adv"),
    advSliders: byId("wp-adv-sliders"),
    caret: byId("wp-caret"),
    bgSwatches: byId("wp-bg-swatches"),
    selact: byId("wp-selact"),
    hintSel: byId("wp-hint-sel"),
    hintEraser: byId("wp-hint-eraser"),
    hintThirds: byId("wp-hint-thirds"),
    thirds: byId("wp-thirds"),
    undo: byId("wp-undo"),
    redo: byId("wp-redo"),
    zoomLabel: byId("wp-zoom-label"),
    onboard: byId("wp-onboard"),
    toast: byId("wp-toast"),
    toastText: byId("wp-toast-text")
  };
  wp.ctx = wp.el.canvas.getContext("2d");
  /*  */
  wp.load(function () {
    wp.applyTheme();
    wp.buildTools();
    wp.buildShapes();
    wp.restoreDrawing();
    wp.rebuild();
    wp.updateCursor(wp.state.tool);
    wp.fit();
    /*  */
    /* A restored seat is taken only as far as it still fits this viewport. */
    if (typeof wp.settings["panel.x"] === "number") wp.clampPanel();
    else wp.placePanel();
    /* The onboarding card is shown once, then never again. */
    if (!wp.settings["onboard.seen"]) wp.el.onboard.classList.remove("hidden");
    /*  */
    chrome.runtime.sendMessage({"action": "opened"}, wp.ignoreError);
    if (wp.isPage()) {
      wp.el.canvas.focus({"preventScroll": true});
      window.parent.postMessage({"wp": "tools-ready"}, wp.parentOrigin());
    }
    chrome.commands.getAll(function (commands) {
      commands.forEach(function (command) {
        if (!command.shortcut) return;
        if (command.name === "frame-thirds") {
          byId("wp-thirds-shortcut").textContent = command.shortcut;
          wp.el.thirds.setAttribute("aria-keyshortcuts", command.shortcut);
        }
        if (command.name === "toggle-pen-shape") {
          wp.el.tools.querySelectorAll('[data-tool="draw"], [data-tool="shapes"]').forEach(function (button) {
            button.title += " (" + command.shortcut + ")";
            var keys = button.getAttribute("aria-keyshortcuts");
            button.setAttribute("aria-keyshortcuts", keys ? keys + " " + command.shortcut : command.shortcut);
          });
        }
      });
    });
  });
  byId("wp-version").textContent = "v" + chrome.runtime.getManifest().version;
  /*  */
  var on = function (id, handler) {
    var node = byId(id);
    if (node) node.addEventListener("click", handler);
  };
  on("wp-pill", wp.toggleCollapse);
  on("wp-minimize", wp.toggleCollapse);
  on("wp-advbtn", wp.toggleAdvanced);
  on("wp-undo", wp.undo);
  on("wp-redo", wp.redo);
  on("wp-zoom-in", wp.zoomIn);
  on("wp-zoom-out", wp.zoomOut);
  on("wp-zoom-label", wp.resetZoom);
  on("wp-clear", wp.clearAll);
  on("wp-duplicate", wp.duplicateSel);
  on("wp-delete", wp.deleteSel);
  on("wp-thirds", wp.toggleThirds);
  on("wp-save-png", wp.savePng);
  on("wp-print", wp.printIt);
  on("wp-screenshot", wp.screenshot);
  on("wp-save-drawing", wp.saveDrawing);
  on("wp-onboard-ok", wp.dismissOnboard);
  on("wp-help", function () {
    wp.toast(wp.msg("msg_help", "Pick a tool, then draw on the page"));
  });
  on("wp-close", function () {
    chrome.runtime.sendMessage({"action": "close"}, wp.ignoreError);
  });
  on("wp-passthrough", function () {
    wp._passthrough = !wp._passthrough;
    byId("wp-passthrough").classList.toggle("on", wp._passthrough);
    chrome.runtime.sendMessage({"action": "passthrough", "state": wp._passthrough}, wp.ignoreError);
  });
  /*  */
  wp.el.head.addEventListener("pointerdown", wp.headerDown);
  wp.el.canvas.addEventListener("pointerdown", wp.onDown);
  window.addEventListener("pointermove", wp.onMove, {"passive": false});
  window.addEventListener("pointerup", wp.onUp);
  wp.el.canvas.addEventListener("pointercancel", function (e) {
    if (wp.thirdsPointer === e.pointerId) wp.setTool(wp.thirdsReturnTool);
  });
  wp.el.canvas.addEventListener("lostpointercapture", function (e) {
    if (wp.thirdsPointer === e.pointerId) wp.setTool(wp.thirdsReturnTool);
  });
  window.addEventListener("keydown", wp.onKey);
  window.addEventListener("resize", wp.fit);
  /*
    An overlay iframe often gets its first layout without any resize event: the
    frame simply had no box until the page composited it. Without this the
    canvas would keep the 0x0 size measured at start-up and the toolbar would
    never take the seat computed for it.
  */
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(function () {wp.fit()}).observe(document.documentElement);
  }
};

wp.parentOrigin = function () {
  return /^https?:\/\//.test(wp.origin) ? wp.origin : "*";
};

/*
  Answered for the content script that owns the overlay iframe (see inject.js).
  postMessage rather than chrome.runtime, because runtime messages from a
  content script reach the overlay of every open tab; this stays in the frame
  it was sent to.
*/
window.addEventListener("message", function (e) {
  if (e.source !== window.parent || window.parent === window) return;
  if (!e.data || (wp.parentOrigin() !== "*" && e.origin !== wp.origin)) return;
  if (e.data.wp === "tool-command") {
    wp.useToolCommand(e.data.command);
  } else if (e.data.wp === "passthrough-changed") {
    wp._passthrough = !!e.data.state;
    document.getElementById("wp-passthrough").classList.toggle("on", wp._passthrough);
  } else if (e.data.wp === "summon") {
    e.source.postMessage({"wp": "summon-result", "summoned": wp.summon()}, wp.parentOrigin());
  }
});

(function () {
  var params = new URLSearchParams(document.location.search);
  ["tab", "win", "page", "popup"].forEach(function (name) {
    if (params.has(name)) wp.context = name;
  });
  wp.origin = params.get("origin") || "";
  document.documentElement.setAttribute("context", wp.context);
  /* A popup has no viewport of its own until the document claims one. */
  if (wp.context === "popup") {
    document.body.style.width = "780px";
    document.body.style.height = "560px";
  }
})();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}
