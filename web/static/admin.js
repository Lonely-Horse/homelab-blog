/* =========================================================
   LonelyHorse — 后台脚本（§13.3）
   职责 1/4：删除（fetch DELETE，契约见技术文档 §7.4）
   职责 2/4：实时预览（POST /admin/preview，后端待实现）
   职责 3/4：编辑页快捷键与未保存提醒
   职责 4/4：图片上传  —— TODO：POST /admin/upload
   CSP：script-src 'self'，不得内联事件
   ========================================================= */
(function () {
  "use strict";

  function bindDelete() {
    var buttons = document.querySelectorAll(".js-delete");
    Array.prototype.forEach.call(buttons, function (btn) {
      btn.addEventListener("click", function () {
        var url = btn.dataset.url;
        if (!url) return;
        if (!window.confirm("确定删除这条记录？")) return;

        btn.disabled = true;

        fetch(url, { method: "DELETE" })
          .then(function (res) {
            switch (res.status) {
              case 204: // 删除成功
                window.location.reload();
                break;
              case 400: // id 非法
                window.alert("参数错误");
                btn.disabled = false;
                break;
              case 401: // 未登录 / 会话过期
                window.location.href = "/admin/login";
                break;
              case 404: // 记录不存在（可能已被删）
                window.location.reload();
                break;
              default: // 500 及其他
                window.alert("删除失败，请重试");
                btn.disabled = false;
            }
          })
          .catch(function () {
            window.alert("网络异常，请重试");
            btn.disabled = false;
          });
      });
    });
  }

  /* ---------- 编辑页：实时预览 + 快捷键 + 未保存提醒 ---------- */
  function bindEditor() {
    var form = document.getElementById("post-form");
    if (!form) return;

    var content = form.querySelector('textarea[name="content_md"]');
    var preview = document.getElementById("preview-body");
    var previewStatus = document.getElementById("preview-status");
    if (!content || !preview || !previewStatus) return;

    // 预览头与状态元素：缺失时降级为 null，不影响预览主体
    var titleInput = form.querySelector('input[name="title"]');
    var slugInput = form.querySelector('input[name="slug"]');
    var summaryInput = form.querySelector('textarea[name="summary"]');
    var countEl = document.getElementById("editor-count");
    var dirtyEl = document.getElementById("editor-dirty");
    var previewTitle = document.getElementById("preview-title");
    var previewSlug = document.getElementById("preview-slug");
    var previewSummary = document.getElementById("preview-summary");

    var dirty = false;
    var timer = null;
    var inFlight = null;
    var lastRendered = null;

    // 把标题 / slug / 摘要 / 字数同步进预览头和条带。
    // 纯 textContent 写入：不拼 HTML，天然免疫标题里的尖括号
    function updateMeta() {
      var md = content.value;

      if (countEl) {
        var n = md.trim() === "" ? 0 : md.trim().length;
        countEl.textContent = n + " 字";
      }
      if (previewTitle && titleInput) {
        previewTitle.textContent = titleInput.value.trim() || "未命名";
      }
      if (previewSlug && slugInput) {
        var slug = slugInput.value.trim();
        previewSlug.textContent = slug ? "/" + slug : "/draft";
      }
      if (previewSummary && summaryInput) {
        var summary = summaryInput.value.trim();
        previewSummary.textContent = summary;
        previewSummary.hidden = summary === "";
      }
    }

    function setDirty(next) {
      dirty = next;
      if (dirtyEl) dirtyEl.hidden = !next;
    }

    form.addEventListener("input", function () {
      setDirty(true);
      updateMeta();
    });
    form.addEventListener("submit", function () {
      setDirty(false);
    });

    // 有未保存修改时，关闭/刷新页面前由浏览器弹确认框
    window.addEventListener("beforeunload", function (e) {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
    });

    // Ctrl/Cmd + S：沿用当前状态保存，避免把已发布文章误降级成草稿
    document.addEventListener("keydown", function (e) {
      if (!(e.ctrlKey || e.metaKey) || String(e.key).toLowerCase() !== "s") return;
      e.preventDefault();

      var want = form.dataset.status === "published" ? "published" : "draft";
      var btn = form.querySelector(
        'button[type="submit"][name="status"][value="' + want + '"]'
      );
      if (btn) btn.click();
    });

    function renderPreview() {
      var md = content.value;
      if (md === lastRendered) return;

      if (md.trim() === "") {
        preview.innerHTML = '<p class="editor-preview-empty">正文渲染结果会实时出现在这里。</p>';
        previewStatus.textContent = "";
        lastRendered = md;
        return;
      }

      if (inFlight) inFlight.abort();
      inFlight = new AbortController();

      previewStatus.textContent = "渲染中…";

      fetch("/admin/preview", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: "content_md=" + encodeURIComponent(md),
        signal: inFlight.signal
      })
        .then(function (res) {
          if (res.status === 401) {
            window.location.href = "/admin/login";
            return null;
          }
          if (res.status === 404) throw new Error("preview_not_ready");
          if (!res.ok) throw new Error("preview_failed");
          return res.json();
        })
        .then(function (data) {
          if (!data) return;
          // 契约：后端返回已转义、已过滤危险 URL 的 HTML，前端直接替换
          preview.innerHTML = data.html || "";
          lastRendered = md;
          previewStatus.textContent = "";
        })
        .catch(function (err) {
          if (err && err.name === "AbortError") return;
          previewStatus.textContent =
            err && err.message === "preview_not_ready" ? "预览接口未接入" : "预览失败";
        });
    }

    // 输入停顿 450ms 再请求，避免每敲一个字都打一次后端
    content.addEventListener("input", function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(renderPreview, 450);
    });

    // 首屏：预览头与字数先按已保存内容渲染一次
    updateMeta();
    renderPreview();
  }

  /* ---------- 图库页：上传 / 替换 / 删除 / 引用检查 ---------- */
  function galleryStatus(msg, isError) {
    var el = document.getElementById("gallery-status");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.toggle("is-error", !!isError);
  }

  function uploadFile(url, method, file) {
    var fd = new FormData();
    fd.append("file", file);
    return fetch(url, { method: method, body: fd }).then(function (res) {
      if (res.status === 201 || res.status === 200) return { ok: true };
      if (res.status === 401) {
        window.location.href = "/admin/login";
        return { ok: false, msg: "", silent: true };
      }
      if (res.status === 404) return { ok: false, msg: "图片已不存在：" + file.name };
      if (res.status === 409) return { ok: false, msg: "同名已存在：" + file.name };
      if (res.status === 413) return { ok: false, msg: "超过 10 MiB：" + file.name };
      if (res.status === 415) return { ok: false, msg: "格式不支持：" + file.name };
      return { ok: false, msg: "失败(" + res.status + ")：" + file.name };
    });
  }

  function bindGallery() {
    var input = document.getElementById("image-input");
    if (!input) return; // 不是图库页

    /* 上传：串行，避免多张同时占内存与连接 */
    input.addEventListener("change", function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      input.value = "";

      var idx = 0;
      var problems = [];
      function step() {
        if (idx >= files.length) {
          if (!problems.length) {
            window.location.reload();
            return;
          }
          galleryStatus(problems.join("；") + "（其余已上传，刷新页面可见）", true);
          return;
        }
        var f = files[idx++];
        galleryStatus("上传中 " + idx + "/" + files.length + " …", false);
        uploadFile("/admin/images", "POST", f)
          .then(function (r) {
            if (!r.ok && !r.silent) problems.push(r.msg);
            step();
          })
          .catch(function () {
            problems.push("网络异常：" + f.name);
            step();
          });
      }
      step();
    });

    /* 替换：复用同一个隐藏 input，记住当前要替换的名字 */
    var pendingName = null;
    var replaceInput = document.createElement("input");
    replaceInput.type = "file";
    replaceInput.className = "visually-hidden";
    replaceInput.accept = "image/png,image/jpeg,image/webp,image/svg+xml";
    document.body.appendChild(replaceInput);

    replaceInput.addEventListener("change", function () {
      var f = replaceInput.files && replaceInput.files[0];
      var name = pendingName;
      replaceInput.value = "";
      if (!f || !name) return;
      galleryStatus("替换 " + name + " …", false);
      uploadFile("/admin/images/" + encodeURIComponent(name), "PUT", f)
        .then(function (r) {
          if (r.ok) {
            window.location.reload();
            return;
          }
          if (!r.silent) galleryStatus(r.msg, true);
        })
        .catch(function () {
          galleryStatus("网络异常，请重试", true);
        });
    });

    Array.prototype.forEach.call(document.querySelectorAll(".js-replace"), function (btn) {
      btn.addEventListener("click", function () {
        pendingName = btn.dataset.name;
        replaceInput.click();
      });
    });

    /* 复制路径 */
    Array.prototype.forEach.call(document.querySelectorAll(".js-copy"), function (btn) {
      btn.addEventListener("click", function () {
        var path = btn.dataset.path;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(path).then(function () {
            galleryStatus("已复制：" + path, false);
          });
          return;
        }
        var ta = document.createElement("textarea");
        ta.value = path;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        galleryStatus("已复制：" + path, false);
      });
    });

    /* 引用检查 */
    Array.prototype.forEach.call(document.querySelectorAll(".js-usage"), function (btn) {
      btn.addEventListener("click", function () {
        var name = btn.dataset.name;
        fetch("/admin/images/" + encodeURIComponent(name) + "/usage")
          .then(function (res) {
            if (res.status === 401) {
              window.location.href = "/admin/login";
              return null;
            }
            return res.json();
          })
          .then(function (data) {
            if (!data) return;
            var refs = data.posts || [];
            if (!refs.length) {
              galleryStatus(name + " 没有被任何文章引用，可以安全删除", false);
              return;
            }
            var lines = refs.map(function (p) { return "· /posts/" + p.slug; });
            galleryStatus(name + " 被 " + refs.length + " 篇文章引用：" + lines.join(" "), true);
          })
          .catch(function () {
            galleryStatus("查询引用失败", true);
          });
      });
    });

    /* 删除：409 带引用时二次确认强制删除 */
    Array.prototype.forEach.call(document.querySelectorAll(".js-image-delete"), function (btn) {
      btn.addEventListener("click", function () {
        var name = btn.dataset.name;
        if (!window.confirm("删除 " + name + "？引用它的文章会出现破图。")) return;
        btn.disabled = true;

        function del(force) {
          var url = "/admin/images/" + encodeURIComponent(name) + (force ? "?force=1" : "");
          return fetch(url, { method: "DELETE" }).then(function (res) {
            return { status: res.status, body: res.status === 409 ? res.json().catch(function () { return {}; }) : null };
          });
        }

        del(false)
          .then(function (r) {
            if (r.status === 204) {
              window.location.reload();
              return null;
            }
            if (r.status === 404) {
              window.location.reload();
              return null;
            }
            if (r.status === 401) {
              window.location.href = "/admin/login";
              return null;
            }
            if (r.status === 409) {
              return r.body.then(function (data) {
                var refs = data.posts || [];
                var list = refs.map(function (p) { return "· /posts/" + p.slug; }).join("\n");
                if (!window.confirm("这张图被 " + refs.length + " 篇文章引用：\n" + list + "\n\n仍然删除？")) {
                  btn.disabled = false;
                  return null;
                }
                return del(true).then(function (r2) {
                  if (r2.status === 204 || r2.status === 404) {
                    window.location.reload();
                    return null;
                  }
                  btn.disabled = false;
                  galleryStatus("删除失败(" + r2.status + ")", true);
                  return null;
                });
              });
            }
            btn.disabled = false;
            galleryStatus("删除失败(" + r.status + ")", true);
            return null;
          })
          .catch(function () {
            btn.disabled = false;
            galleryStatus("网络异常，请重试", true);
          });
      });
    });

    /* 放大查看：缩略图 → 全屏查看层，Esc / 点背景 / 关闭按钮退出 */
    var lightbox = document.getElementById("lightbox");
    if (lightbox) {
      var lightboxImg = document.getElementById("lightbox-img");
      var lightboxCap = document.getElementById("lightbox-cap");

      function closeLightbox() {
        lightbox.hidden = true;
        lightboxImg.removeAttribute("src");
        lightboxCap.textContent = "";
        document.body.style.overflow = "";
      }

      function openLightbox(name) {
        lightboxImg.src = "/images/" + encodeURIComponent(name);
        lightboxImg.alt = name;
        lightboxCap.textContent = name;
        lightbox.hidden = false;
        document.body.style.overflow = "hidden";
      }

      Array.prototype.forEach.call(document.querySelectorAll(".gallery-zoom"), function (btn) {
        btn.addEventListener("click", function () {
          openLightbox(btn.dataset.name);
        });
      });

      lightbox.addEventListener("click", function (e) {
        if (e.target === lightbox) closeLightbox();
      });
      lightbox.querySelector(".lightbox-close").addEventListener("click", closeLightbox);
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !lightbox.hidden) closeLightbox();
      });
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    bindDelete();
    bindEditor();
    bindGallery();
  });
})();
