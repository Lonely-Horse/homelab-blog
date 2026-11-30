/* =========================================================
   LonelyHorse — 全局脚本
   职责：主题切换（记忆于 localStorage）+ 首页幕布交互
   CSP：script-src 'self'，禁止内联事件，全部在外部文件里 addEventListener
   ========================================================= */
(function () {
  "use strict";

  /* ---------- 主题 ---------- */
  var THEME_KEY = "hb-theme";

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme === "light" ? "light" : "dark";
  }

  function readTheme() {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch (e) {
      return null;
    }
  }

  function saveTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (e) {
      /* 隐私模式下 localStorage 可能不可用，忽略即可 */
    }
  }

  function currentTheme() {
    return document.documentElement.dataset.theme === "light" ? "light" : "dark";
  }

  function bindThemeToggle() {
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    Array.prototype.forEach.call(buttons, function (btn) {
      btn.addEventListener("click", function () {
        var next = currentTheme() === "light" ? "dark" : "light";
        applyTheme(next);
        saveTheme(next);
        btn.setAttribute("aria-label", next === "light" ? "切换到暗色主题" : "切换到亮色主题");
      });
    });
  }

  /* ---------- 浮动返回按钮 ---------- */
  function bindBack() {
    var btns = document.querySelectorAll("[data-back]");
    Array.prototype.forEach.call(btns, function (btn) {
      btn.addEventListener("click", function () {
        var fallback = btn.getAttribute("data-fallback") || "/posts";
        // history.length 含当前页；>1 才认为有可返回的上一条，否则退到 fallback
        if (window.history.length > 1) {
          window.history.back();
        } else {
          window.location.href = fallback;
        }
      });
    });
  }

  /* ---------- 首页幕布：点击 / 键盘 / 上拉 拉起 ---------- */
  function bindCurtain() {
    var curtain = document.getElementById("curtain");
    if (!curtain) return;

    var enterUrl = curtain.dataset.enter || "/posts";
    var opened = false;

    function open() {
      if (opened) return;
      opened = true;
      curtain.classList.remove("is-dragging");
      // 清掉手势期间写入的行内 transform：行内样式优先级高于 .is-open，
      // 残留一次平板上的“异常中断”就会把幕布顶偏、露出底色
      curtain.style.transform = "";
      curtain.style.setProperty("--drag", "0");
      curtain.classList.add("is-open");

      // 动画结束后进入文章列表；transitionend + 定时器双保险
      var timer = null;
      function go() {
        if (timer) clearTimeout(timer);
        curtain.removeEventListener("transitionend", go);
        window.location.href = enterUrl;
      }
      curtain.addEventListener("transitionend", go);
      timer = setTimeout(go, 1600);
    }

    // 点击 / 回车 / 空格
    curtain.addEventListener("click", open);
    curtain.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        open();
      }
    });

    // 上拉手势
    var startY = 0;
    var dy = 0;
    var dragging = false;

    // pointermove 可能每帧触发多次，用 rAF 合并成每帧一次写入，避免抖动
    var rafId = null;
    function paint() {
      rafId = null;
      // 幕布本身上移；同时把 0~1 的进度写进 --drag，
      // 让 .curtain-inner 的 opacity/transform 跟着做视差淡出（CSS 侧计算）
      curtain.style.transform = "translate3d(0," + dy + "px,0)";
      var progress = Math.min(1, Math.abs(dy) / (window.innerHeight * 0.5));
      curtain.style.setProperty("--drag", String(progress));
    }

    curtain.addEventListener("pointerdown", function (e) {
      if (opened) return;
      dragging = true;
      startY = e.clientY;
      dy = 0;
      curtain.classList.add("is-dragging");
      if (curtain.setPointerCapture) {
        try { curtain.setPointerCapture(e.pointerId); } catch (err) {}
      }
    });

    curtain.addEventListener("pointermove", function (e) {
      if (!dragging || opened) return;
      dy = e.clientY - startY;
      if (dy > 0) dy = 0; // 只允许向上拉
      if (rafId === null) rafId = window.requestAnimationFrame(paint);
    });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }

      var threshold = window.innerHeight * 0.18;
      if (-dy > threshold) {
        // 先解除拖拽态的瞬时定位，再交回 CSS 过渡到 -100%
        curtain.classList.remove("is-dragging");
        window.requestAnimationFrame(function () {
          curtain.style.transform = "";
          curtain.style.setProperty("--drag", "0");
          open();
        });
      } else {
        // 未过阈值：回弹（--drag 归零，内容随过渡淡回）
        curtain.classList.remove("is-dragging");
        curtain.style.transform = "";
        curtain.style.setProperty("--drag", "0");
      }
    }

    curtain.addEventListener("pointerup", endDrag);
    curtain.addEventListener("pointercancel", endDrag);
    // 触摸被系统/浏览器打断时可能只发 lostpointercapture：
    // 这里只做归位（不判定是否进入），避免残留位移把幕布顶偏
    curtain.addEventListener("lostpointercapture", function () {
      if (!dragging) return;
      dragging = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      curtain.classList.remove("is-dragging");
      curtain.style.transform = "";
      curtain.style.setProperty("--drag", "0");
    });
  }

  /* ---------- 文章目录：折叠子树 + 滚动高亮（§20.6） ----------
     结构与 id 全在后端 toc_html 里；这里只加按钮与状态类。
     不用 <details>/<summary>（链接与折叠不可分离），不用 IntersectionObserver
     （答的是"是否可见"，不是"读到哪节"）。 */
  function bindTOC() {
    var nav = document.querySelector(".toc .toc-nav");
    var body = document.querySelector(".article-body");
    if (!nav || !body) return;

    // 折叠：有子列表的 li 前置一个 <button>，点按钮只折叠、点链接只跳转
    var items = nav.querySelectorAll("li");
    Array.prototype.forEach.call(items, function (li) {
      var sub = null;
      for (var i = 0; i < li.children.length; i++) {
        if (li.children[i].tagName === "OL") { sub = li.children[i]; break; }
      }
      if (!sub) return;
      li.classList.add("has-children");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toc-toggle";
      btn.setAttribute("aria-expanded", "true");
      btn.setAttribute("aria-label", "折叠或展开该小节");
      btn.addEventListener("click", function () {
        var collapsed = li.classList.toggle("is-collapsed");
        btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      });
      li.insertBefore(btn, li.firstChild);
    });

    var links = nav.querySelectorAll('a[href^="#"]');
    var headings = body.querySelectorAll("h2[id], h3[id], h4[id]");
    if (!links.length || !headings.length) return;

    // offsetTop 是相对最近定位祖先的（.article 是 relative），
    // 必须沿 offsetParent 链累加成文档坐标，才能与 scrollY 比较
    function docTop(el) {
      var t = 0;
      while (el) { t += el.offsetTop; el = el.offsetParent; }
      return t;
    }
    var tops = [];
    function measure() {
      tops = [];
      Array.prototype.forEach.call(headings, function (h) { tops.push(docTop(h)); });
    }
    measure();

    var OFFSET = 96; // 与 scroll-margin-top 对齐
    var ticking = false;

    function update() {
      ticking = false;
      var y = window.scrollY + OFFSET;
      var current = null;
      for (var i = 0; i < headings.length; i++) {
        if (tops[i] <= y) { current = headings[i].id; } else { break; }
      }
      // 页底最后一节可能永远够不到 OFFSET 线：触底时强制激活最后一条
      var doc = document.documentElement;
      if (window.scrollY + window.innerHeight >= doc.scrollHeight - 2) {
        current = headings[headings.length - 1].id;
      }
      Array.prototype.forEach.call(links, function (a) {
        if (current && a.getAttribute("href") === "#" + current) {
          a.setAttribute("aria-current", "true");
        } else {
          a.removeAttribute("aria-current");
        }
      });
    }

    function onScroll() {
      if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    // resize 后布局坐标会变：必须重测 tops 再刷新高亮，否则锚点错位
    window.addEventListener("resize", function () {
      measure();
      onScroll();
    }, { passive: true });
    update();
  }

  /* ---------- 正文图片：点击放大，滚轮 / 按钮缩放，拖拽平移 ----------
     正文 HTML 由后端渲染，这里不动结构，只给 .prose 里的 img 绑行为。
     CSS transform 缩放：矢量 SVG 放大不糊，位图放大也有浏览器插值兜底。 */
  function bindProseZoom() {
    var prose = document.querySelector(".prose");
    if (!prose) return;
    var imgs = prose.querySelectorAll("img");
    if (!imgs.length) return;

    var layer = document.createElement("div");
    layer.className = "zoom-layer";
    layer.hidden = true;
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-modal", "true");
    layer.setAttribute("aria-label", "图片查看");

    var bar = document.createElement("div");
    bar.className = "zoom-bar";

    var nameEl = document.createElement("span");
    nameEl.className = "zoom-name";

    var pctEl = document.createElement("span");
    pctEl.className = "zoom-pct";

    function mkBtn(act, label, title) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "zoom-btn";
      b.dataset.act = act;
      b.textContent = label;
      b.title = title;
      b.setAttribute("aria-label", title);
      return b;
    }

    var btnOut = mkBtn("out", "−", "缩小");
    var btnFit = mkBtn("fit", "适应", "适应窗口");
    var btnOne = mkBtn("one", "1:1", "原始大小");
    var btnIn = mkBtn("in", "+", "放大");
    var btnClose = mkBtn("close", "关闭", "关闭（Esc）");
    btnClose.classList.add("zoom-close");

    [nameEl, pctEl, btnOut, btnFit, btnOne, btnIn, btnClose].forEach(function (el) {
      bar.appendChild(el);
    });

    var stage = document.createElement("div");
    stage.className = "zoom-stage";

    var img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    stage.appendChild(img);

    layer.appendChild(bar);
    layer.appendChild(stage);
    document.body.appendChild(layer);

    var scale = 1, tx = 0, ty = 0, fitScale = 1;
    var MIN = 0.1, MAX = 8;
    var lastFocus = null;

    // 下限跟随"适应"比例：超大 SVG 在平板上适应值可能小于 0.1，
    // 写死 MIN 会把图硬拉到 10%，看着像被放大而不是缩小
    function clamp(v) {
      return Math.min(MAX, Math.max(minScale(), v));
    }

    function minScale() {
      return fitScale > 0 ? Math.min(MIN, fitScale) : MIN;
    }

    function apply() {
      img.style.transform =
        "translate(calc(-50% + " + tx + "px), calc(-50% + " + ty + "px)) scale(" + scale + ")";
      pctEl.textContent = Math.round(scale * 100) + "%";
    }

    // 适应窗口：等比缩进舞台，小图不硬拉大（位图会被插值糊掉）
    function computeFit() {
      var sw = stage.clientWidth - 48;
      var sh = stage.clientHeight - 48;
      var nw = img.naturalWidth || 0;
      var nh = img.naturalHeight || 0;
      if (!nw || !nh || sw <= 0 || sh <= 0) return 0;
      var s = Math.min(sw / nw, sh / nh);
      return s > 1 ? 1 : s;
    }

    function reset() {
      if (layer.hidden) return;
      var f = computeFit();
      // 刚 unhide 时还量不到舞台尺寸（Safari 上偶发 clientHeight=0），下一帧再量一次
      if (!f) {
        window.requestAnimationFrame(reset);
        return;
      }
      fitScale = f;
      scale = f;
      tx = 0;
      ty = 0;
      apply();
    }

    // 以舞台中心为原点的 (cx, cy) 作为缩放锚点，指针下的像素保持不动
    function zoomAt(factor, cx, cy) {
      var next = clamp(scale * factor);
      if (next === scale) return;
      var k = next / scale;
      tx = cx - (cx - tx) * k;
      ty = cy - (cy - ty) * k;
      scale = next;
      apply();
    }

    function centerOf(e) {
      var rect = stage.getBoundingClientRect();
      return {
        x: e.clientX - rect.left - rect.width / 2,
        y: e.clientY - rect.top - rect.height / 2
      };
    }

    function open(src, alt, from) {
      lastFocus = from || null;
      nameEl.textContent = alt || "";
      img.alt = alt || "";
      pctEl.textContent = "…";
      layer.hidden = false;
      document.body.classList.add("is-zoom-open");
      img.onload = reset;
      img.src = src;
      // 命中缓存时 load 不会再触发，complete 为真就直接量
      if (img.complete && img.naturalWidth) reset();
      btnClose.focus();
    }

    function close() {
      layer.hidden = true;
      document.body.classList.remove("is-zoom-open");
      pts = {};
      dragging = false;
      stage.classList.remove("is-dragging");
      img.onload = null;
      img.removeAttribute("src");
      img.style.transform = "";
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }

    Array.prototype.forEach.call(imgs, function (el) {
      el.classList.add("is-zoomable");
      el.setAttribute("tabindex", "0");
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", (el.alt ? el.alt : "正文图片") + "，点击放大查看");

      el.addEventListener("click", function () {
        open(el.currentSrc || el.src, el.alt, el);
      });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
          e.preventDefault();
          open(el.currentSrc || el.src, el.alt, el);
        }
      });
    });

    // 滚轮缩放：必须 passive:false 才能拦住页面滚动
    stage.addEventListener("wheel", function (e) {
      e.preventDefault();
      var p = centerOf(e);
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.x, p.y);
    }, { passive: false });

    var dragging = false, moved = false;
    var startX = 0, startY = 0, baseX = 0, baseY = 0;

    // 指针表：单指拖拽，双指捏合。平板上用户第一反应是捏，不是找按钮
    var pts = {};
    var pinchDist = 0, pinchScale = 1, pinchCx = 0, pinchCy = 0;

    function ptList() {
      var out = [];
      for (var id in pts) { if (Object.prototype.hasOwnProperty.call(pts, id)) out.push(pts[id]); }
      return out;
    }

    function dist(a, b) {
      var dx = a.x - b.x, dy = a.y - b.y;
      return Math.sqrt(dx * dx + dy * dy);
    }

    stage.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (stage.setPointerCapture) {
        try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      }

      var list = ptList();
      if (list.length >= 2) {
        // 进入捏合：清掉拖拽基准，避免抬手时被当成滑动翻页
        dragging = false;
        moved = true;
        pinchDist = dist(list[0], list[1]) || 1;
        pinchScale = scale;
        var rect = stage.getBoundingClientRect();
        pinchCx = (list[0].x + list[1].x) / 2 - rect.left - rect.width / 2;
        pinchCy = (list[0].y + list[1].y) / 2 - rect.top - rect.height / 2;
        stage.classList.remove("is-dragging");
        return;
      }

      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      baseX = tx;
      baseY = ty;
      stage.classList.add("is-dragging");
    });

    stage.addEventListener("pointermove", function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };

      var list = ptList();
      if (list.length >= 2) {
        var d = dist(list[0], list[1]);
        if (pinchDist > 0) {
          var next = clamp(pinchScale * (d / pinchDist));
          var k = next / scale;
          // 锚点取双指中点：捏合时手指下的像素不跑
          tx = pinchCx - (pinchCx - tx) * k;
          ty = pinchCy - (pinchCy - ty) * k;
          scale = next;
          apply();
        }
        return;
      }

      if (!dragging) return;
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      tx = baseX + dx;
      ty = baseY + dy;
      apply();
    });

    function endDrag(e) {
      if (e && e.pointerId !== undefined) delete pts[e.pointerId];

      // 捏合结束后剩下的那根手指不要接着拖
      if (ptList().length >= 1) {
        dragging = false;
        stage.classList.remove("is-dragging");
        return;
      }

      if (!dragging) return;
      dragging = false;
      stage.classList.remove("is-dragging");

      // 触屏下滑关闭：只在"未放大"且明显纵向拖动时生效，不影响看图
      if (e && e.pointerType !== "mouse" && !moved) return;
      if (e && e.pointerType !== "mouse" && scale <= fitScale * 1.02) {
        var dy2 = e.clientY - startY;
        var dx2 = e.clientX - startX;
        if (dy2 > 90 && Math.abs(dy2) > Math.abs(dx2) * 1.5) close();
      }
    }
    stage.addEventListener("pointerup", endDrag);
    stage.addEventListener("pointercancel", endDrag);
    stage.addEventListener("lostpointercapture", function (e) {
      if (e && e.pointerId !== undefined) delete pts[e.pointerId];
      dragging = false;
      stage.classList.remove("is-dragging");
    });

    // 双击：已在放大态就回适应，否则放大 2 倍
    stage.addEventListener("dblclick", function (e) {
      var p = centerOf(e);
      if (scale > fitScale * 1.05) {
        tx = 0;
        ty = 0;
        scale = fitScale;
        apply();
      } else {
        zoomAt(2, p.x, p.y);
      }
    });

    bar.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("button[data-act]") : null;
      if (!btn) return;
      var act = btn.dataset.act;
      if (act === "in") {
        zoomAt(1.25, 0, 0);
      } else if (act === "out") {
        zoomAt(1 / 1.25, 0, 0);
      } else if (act === "fit") {
        tx = 0;
        ty = 0;
        scale = fitScale;
        apply();
      } else if (act === "one") {
        tx = 0;
        ty = 0;
        scale = 1;
        apply();
      } else if (act === "close") {
        close();
      }
    });

    document.addEventListener("keydown", function (e) {
      if (layer.hidden) return;
      if (e.key === "Escape") {
        close();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomAt(1.25, 0, 0);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomAt(1 / 1.25, 0, 0);
      } else if (e.key === "0") {
        e.preventDefault();
        tx = 0;
        ty = 0;
        scale = fitScale;
        apply();
      }
    });

    window.addEventListener("resize", function () {
      if (layer.hidden) return;
      reset();
    }, { passive: true });
  }

  /* ---------- 启动 ---------- */
  // 主题尽量早应用，减少首屏闪烁（CSP 禁内联脚本，无法在 <head> 同步执行）
  var saved = readTheme();
  if (saved) applyTheme(saved);

  document.addEventListener("DOMContentLoaded", function () {
    bindThemeToggle();
    bindBack();
    bindCurtain();
    bindTOC();
    bindProseZoom();
  });
})();
