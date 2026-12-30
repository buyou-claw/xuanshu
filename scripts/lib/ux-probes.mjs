/**
 * 玄枢 v2 定量 UX 体验探针引擎（9 项探针 + 9 项活体 DOM 变异金丝雀 + 基线棘轮）。
 *
 * 工程防误报纪律：
 *   1. 使用 getVisibleRect 沿滚动/裁剪祖先链逐层裁剪元素矩形，避免合法 overflow-y:auto 滚动区外的元素误报；
 *   2. 使用 Math.min(vw, screenWidth) 兜底防移动端自动缩放隐藏水平溢出；
 *   3. 对比度沿 DOM 祖先链合成半透明 RGBA 背景，真实反映星穹/素雅双风格 × 浅/深四态计算色彩；
 *   4. 每项探针必须经对应的活体 DOM 金丝雀变异抓红自证（单向 expected_red），禁止弱化阈值掩盖缺陷。
 */

export const PROBE_IDS = Object.freeze([
  'viewport.overflow',
  'text.clip',
  'text.overlap',
  'control.occluded',
  'hit.min_size',
  'contrast.wcag',
  'media.broken',
  'a11y.interactive',
  'toast.occlusion',
  'semantic.placeholder_text',
  'semantic.domain_integrity',
  'semantic.error_hygiene',
])

export async function runUxProbes(cdp, { scene = 'default', mobile = false } = {}) {
  const payload = await cdp.evaluate(`(() => {
    const mobile = ${Boolean(mobile)};
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const screenW = window.screen?.width || vw;
    const layoutRefW = Math.min(vw, screenW);
    const findings = [];
    let measurements = 0;

    function shortSelector(el) {
      if (!el || el.nodeType !== 1) return 'unknown';
      const tag = el.tagName.toLowerCase();
      if (el.id) return tag + '#' + el.id;
      const aria = el.getAttribute('aria-label');
      if (aria) return tag + '[aria-label="' + aria.slice(0, 24) + '"]';
      const txt = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 20);
      return txt ? tag + '("' + txt + '")' : tag;
    }

    function isHidden(el) {
      if (!el || el.nodeType !== 1) return true;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity) < 0.05) return true;
      if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
      return false;
    }

    function getVisibleRect(el) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0.5 || r.height <= 0.5) return null;
      let left = r.left;
      let top = r.top;
      let right = r.right;
      let bottom = r.bottom;
      let cur = el.parentElement;
      while (cur && cur !== document.documentElement) {
        const st = window.getComputedStyle(cur);
        const clipX = st.overflowX === 'hidden' || st.overflowX === 'clip' || st.overflowX === 'auto' || st.overflowX === 'scroll';
        const clipY = st.overflowY === 'hidden' || st.overflowY === 'clip' || st.overflowY === 'auto' || st.overflowY === 'scroll';
        if (clipX || clipY) {
          const cr = cur.getBoundingClientRect();
          if (clipX) {
            left = Math.max(left, cr.left);
            right = Math.min(right, cr.right);
          }
          if (clipY) {
            top = Math.max(top, cr.top);
            bottom = Math.min(bottom, cr.bottom);
          }
        }
        cur = cur.parentElement;
      }
      left = Math.max(left, 0);
      top = Math.max(top, 0);
      right = Math.min(right, vw);
      bottom = Math.min(bottom, vh);
      if (right - left <= 1 || bottom - top <= 1) return null;
      return { left, top, right, bottom, width: right - left, height: bottom - top, raw: r };
    }

    function parseRgba(str) {
      if (!str || str === 'transparent') return [0, 0, 0, 0];
      const m = str.match(/rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,/\\s]+([\\d.]+))?\\s*\\)/i);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    }

    function compositeOver(fg, bg) {
      const a = fg[3];
      if (a >= 0.999) return [fg[0], fg[1], fg[2], 1];
      const outA = a + bg[3] * (1 - a);
      if (outA <= 0) return [255, 255, 255, 1];
      return [
        (fg[0] * a + bg[0] * bg[3] * (1 - a)) / outA,
        (fg[1] * a + bg[1] * bg[3] * (1 - a)) / outA,
        (fg[2] * a + bg[2] * bg[3] * (1 - a)) / outA,
        outA,
      ];
    }

    function effectiveBg(el) {
      const stack = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0.01) stack.push(bg);
        cur = cur.parentElement;
      }
      const theme = document.documentElement.getAttribute('data-theme');
      let acc = theme === 'dark' ? [14, 18, 28, 1] : [250, 248, 244, 1];
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        acc = compositeOver(stack[i], acc);
      }
      return acc;
    }

    function relLum(rgb) {
      const [r, g, b] = [rgb[0], rgb[1], rgb[2]].map((c) => {
        const s = Math.max(0, Math.min(255, c)) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    function contrast(fg, bg) {
      const l1 = relLum(fg);
      const l2 = relLum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    // 1. viewport.overflow
    measurements += 1;
    const docScrollW = document.documentElement.scrollWidth;
    if (docScrollW > layoutRefW + 2) {
      findings.push({
        probe: 'viewport.overflow',
        severity: 'high',
        target: 'documentElement',
        detail: 'scrollWidth=' + docScrollW + ' > layoutRefW=' + layoutRefW,
      });
    }
    const containers = document.querySelectorAll('main > div, main section, header, nav');
    for (const el of containers) {
      if (isHidden(el)) continue;
      measurements += 1;
      const st = window.getComputedStyle(el);
      if (st.overflowX === 'auto' || st.overflowX === 'scroll' || st.overflowX === 'hidden' || st.overflowX === 'clip') continue;
      if (el.scrollWidth > el.clientWidth + 4 && el.getBoundingClientRect().right > layoutRefW + 2) {
        findings.push({
          probe: 'viewport.overflow',
          severity: 'high',
          target: shortSelector(el),
          detail: 'container scrollWidth=' + el.scrollWidth + ' > clientWidth=' + el.clientWidth,
        });
      }
    }

    // 2. text.clip
    const clipTargets = document.querySelectorAll('h1, h2, h3, button, [role="tab"], header a, nav button');
    for (const el of clipTargets) {
      if (isHidden(el)) continue;
      const vr = getVisibleRect(el);
      if (!vr) continue;
      const txt = (el.textContent || '').trim();
      if (!txt) continue;
      measurements += 1;
      const st = window.getComputedStyle(el);
      const allowsEllipsis = st.textOverflow === 'ellipsis' && st.overflowX === 'hidden';
      if (!allowsEllipsis && (st.overflowX === 'hidden' || st.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 5) {
        findings.push({
          probe: 'text.clip',
          severity: 'medium',
          target: shortSelector(el),
          detail: 'horizontal text clip scrollWidth=' + el.scrollWidth + ' > clientWidth=' + el.clientWidth,
        });
      }
      if ((st.overflowY === 'hidden' || st.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 6) {
        findings.push({
          probe: 'text.clip',
          severity: 'medium',
          target: shortSelector(el),
          detail: 'vertical text clip scrollHeight=' + el.scrollHeight + ' > clientHeight=' + el.clientHeight,
        });
      }
    }

    // 3. text.overlap
    const textBoxes = [];
    const textNodes = document.querySelectorAll('h1, h2, h3, p, button, [role="tab"], label');
    for (const el of textNodes) {
      if (isHidden(el)) continue;
      const directText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0);
      if (!directText) continue;
      const vr = getVisibleRect(el);
      if (!vr || vr.width < 8 || vr.height < 8) continue;
      textBoxes.push({ el, vr });
    }
    for (let i = 0; i < textBoxes.length; i += 1) {
      for (let j = i + 1; j < textBoxes.length; j += 1) {
        const a = textBoxes[i];
        const b = textBoxes[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        measurements += 1;
        const ix = Math.max(0, Math.min(a.vr.right, b.vr.right) - Math.max(a.vr.left, b.vr.left));
        const iy = Math.max(0, Math.min(a.vr.bottom, b.vr.bottom) - Math.max(a.vr.top, b.vr.top));
        if (ix > 4 && iy > 4) {
          const areaA = a.vr.width * a.vr.height;
          const areaB = b.vr.width * b.vr.height;
          const ratio = (ix * iy) / Math.min(areaA, areaB);
          if (ratio > 0.25) {
            findings.push({
              probe: 'text.overlap',
              severity: 'high',
              target: shortSelector(a.el) + ' <> ' + shortSelector(b.el),
              detail: 'overlap=' + Math.round(ratio * 100) + '% (' + Math.round(ix) + 'x' + Math.round(iy) + 'px)',
            });
          }
        }
      }
    }

    // 4 & 5. control.occluded + hit.min_size
    const minHit = mobile ? 32 : 22;
    const interactive = document.querySelectorAll('button, [role="tab"], a[href], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select');
    for (const el of interactive) {
      if (isHidden(el) || el.disabled) continue;
      const vr = getVisibleRect(el);
      if (!vr) continue;
      measurements += 2;
      const rawW = vr.raw.width;
      const rawH = vr.raw.height;
      const st = window.getComputedStyle(el);
      const isInlineTextLink = (el.tagName === 'BUTTON' || el.tagName === 'A') && st.display.includes('inline') && st.paddingTop === '0px' && st.paddingBottom === '0px';
      if (!isInlineTextLink && (rawW < minHit || rawH < minHit)) {
        findings.push({
          probe: 'hit.min_size',
          severity: 'medium',
          target: shortSelector(el),
          detail: 'size=' + Math.round(rawW) + 'x' + Math.round(rawH) + 'px < ' + minHit + 'px',
        });
      }
      if (vr.width >= 10 && vr.height >= 10) {
        const cx = Math.min(vw - 1, Math.max(1, vr.left + vr.width / 2));
        const cy = Math.min(vh - 1, Math.max(1, vr.top + vr.height / 2));
        const hit = document.elementFromPoint(cx, cy);
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
          // Ignore legitimate modal/drawer backdrop covering background page controls
          const inOverlay = Boolean(hit.closest('[role="dialog"], [data-toast-item="true"]'));
          const selfInOverlay = Boolean(el.closest('[role="dialog"]'));
          if (!inOverlay || selfInOverlay || hit.closest('[data-toast-item="true"]')) {
            findings.push({
              probe: 'control.occluded',
              severity: 'high',
              target: shortSelector(el),
              detail: 'center (' + Math.round(cx) + ',' + Math.round(cy) + ') hit ' + shortSelector(hit),
            });
          }
        }
      }
    }

    // 6. contrast.wcag
    const contrastTargets = document.querySelectorAll('h1, h2, h3, p, button, [role="tab"], label');
    for (const el of contrastTargets) {
      if (isHidden(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const directText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim().length >= 2);
      if (!directText) continue;
      const vr = getVisibleRect(el);
      if (!vr || vr.width < 8 || vr.height < 8) continue;
      const st = window.getComputedStyle(el);
      const fg = parseRgba(st.color);
      if (!fg || fg[3] < 0.2) continue;
      const bg = effectiveBg(el);
      const blendedFg = compositeOver(fg, bg);
      const ratio = contrast(blendedFg, bg);
      const fontSize = Number.parseFloat(st.fontSize) || 14;
      const fontWeight = Number.parseInt(st.fontWeight, 10) || 400;
      const isLarge = fontSize >= 18 || (fontSize >= 14 && fontWeight >= 700);
      const minRatio = isLarge ? 3.0 : 4.2;
      measurements += 1;
      if (ratio < minRatio) {
        findings.push({
          probe: 'contrast.wcag',
          severity: 'high',
          target: shortSelector(el),
          detail: 'contrast=' + ratio.toFixed(2) + ' < ' + minRatio + ' (fg=' + st.color + ')',
        });
      }
    }

    // 7. media.broken
    for (const img of document.querySelectorAll('img')) {
      if (isHidden(img)) continue;
      measurements += 1;
      if (!img.complete || img.naturalWidth === 0) {
        findings.push({
          probe: 'media.broken',
          severity: 'high',
          target: shortSelector(img),
          detail: 'broken image src=' + (img.getAttribute('src') || '(empty)'),
        });
      }
    }
    for (const canvas of document.querySelectorAll('canvas')) {
      if (isHidden(canvas)) continue;
      measurements += 1;
      const r = canvas.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        findings.push({
          probe: 'media.broken',
          severity: 'medium',
          target: shortSelector(canvas),
          detail: 'zero-size visible canvas',
        });
      }
    }

    // 8. a11y.interactive
    const seenIds = new Set();
    for (const el of document.querySelectorAll('[id]')) {
      const id = el.id;
      if (!id) continue;
      measurements += 1;
      if (seenIds.has(id)) {
        findings.push({
          probe: 'a11y.interactive',
          severity: 'medium',
          target: '#' + id,
          detail: 'duplicate DOM id',
        });
      }
      seenIds.add(id);
    }
    for (const btn of document.querySelectorAll('button, [role="button"]')) {
      if (isHidden(btn)) continue;
      measurements += 1;
      const label = (
        btn.getAttribute('aria-label') ||
        btn.getAttribute('title') ||
        (btn.getAttribute('aria-labelledby') ? 'labelledby' : '') ||
        (btn.textContent || '').trim()
      ).trim();
      if (!label) {
        findings.push({
          probe: 'a11y.interactive',
          severity: 'high',
          target: shortSelector(btn),
          detail: 'interactive button lacks accessible name',
        });
      }
    }

    // 9. toast.occlusion
    const toasts = [...document.querySelectorAll('[data-toast-item="true"]')].filter((t) => !isHidden(t));
    if (toasts.length > 0) {
      const primaryBtns = [...document.querySelectorAll('button')].filter((b) => {
        if (isHidden(b) || b.closest('[data-toast-item="true"]')) return false;
        const txt = (b.textContent || '').trim();
        return /保存|发送|确认|开问|立即|开始/.test(txt);
      });
      for (const t of toasts) {
        const tr = t.getBoundingClientRect();
        for (const b of primaryBtns) {
          const br = getVisibleRect(b);
          if (!br) continue;
          measurements += 1;
          const overlap = tr.left < br.right && tr.right > br.left && tr.top < br.bottom && tr.bottom > br.top;
          if (overlap) {
            findings.push({
              probe: 'toast.occlusion',
              severity: 'high',
              target: shortSelector(b),
              detail: 'toast overlaps primary button',
            });
          }
        }
      }
    }

    // 10. semantic.placeholder_text (NaN / undefined / Infinity / [object Object] / {{...}})
    const PLACEHOLDER_RE = /\\b(?:undefined|NaN|Infinity)\\b|\\[object Object\\]|\\{\\{[^}]+\\}\\}/;
    const leafNodes = document.querySelectorAll('main span, main p, main div, main h1, main h2, main h3, main td, main th, main button, main b, main strong');
    for (const el of leafNodes) {
      if (isHidden(el)) continue;
      let direct = '';
      for (const n of el.childNodes) {
        if (n.nodeType === 3) direct += n.nodeValue || '';
      }
      const txt = direct.trim();
      if (!txt) continue;
      measurements += 1;
      const m = txt.match(PLACEHOLDER_RE);
      if (m) {
        findings.push({
          probe: 'semantic.placeholder_text',
          severity: 'high',
          target: shortSelector(el),
          detail: 'broken placeholder token "' + m[0] + '" in "' + txt.slice(0, 60) + '"',
        });
      }
    }

    // 11. semantic.domain_integrity (non-empty main view; bazi/ziwei views must not degrade to hollow empty shells)
    const mainEl = document.querySelector('main') || document.body;
    const mainText = (mainEl?.innerText || '').trim();
    measurements += 1;
    if (mainText.length < 20) {
      findings.push({
        probe: 'semantic.domain_integrity',
        severity: 'high',
        target: 'main',
        detail: 'main view rendered hollow/empty content (len=' + mainText.length + ')',
      });
    }
    const emptyPalaceCount = (mainText.match(/空宫/g) || []).length;
    if (emptyPalaceCount >= 8) {
      findings.push({
        probe: 'semantic.domain_integrity',
        severity: 'high',
        target: 'main.ziwei',
        detail: 'ziwei chart degenerated to ' + emptyPalaceCount + ' empty palaces (空宫)',
      });
    }

    // 12. semantic.error_hygiene (strict full-class scan on error/toast/alert surfaces + crash/secret scan on main)
    const ERR_FULL_RE = /OpenCode(?:\\s+Go)?|\\b(?:HOROSA_PYTHON_EXE|HOROSA_RUNTIME_ROOT|OPENCODE_GO_API_KEY|DEEPSEEK_API_KEY|LLM_API_KEY)\\b|\\bsk-[A-Za-z0-9_-]{8,}\\b|\\b(?:ECONNRESET|ETIMEDOUT|ENOENT|TypeError|ReferenceError|SyntaxError|Traceback)\\b|(?:[A-Za-z]:\\\\(?:Users|horosa|ai_project)\\\\)/i;
    const MAIN_CRASH_RE = /\\b(?:HOROSA_PYTHON_EXE|HOROSA_RUNTIME_ROOT|OPENCODE_GO_API_KEY|DEEPSEEK_API_KEY|LLM_API_KEY)\\b|\\bsk-[A-Za-z0-9_-]{8,}\\b|\\b(?:ECONNRESET|ETIMEDOUT|ENOENT|TypeError|ReferenceError|SyntaxError|Traceback)\\b/;
    const errSurfaces = document.querySelectorAll('[data-toast-item="true"], [role="alert"], .error, .err, [data-error-banner]');
    let errorLeakFound = false;
    for (const el of errSurfaces) {
      if (isHidden(el)) continue;
      const txt = (el.innerText || el.textContent || '').trim();
      if (!txt) continue;
      measurements += 1;
      const m = txt.match(ERR_FULL_RE);
      if (m) {
        findings.push({
          probe: 'semantic.error_hygiene',
          severity: 'high',
          target: shortSelector(el),
          detail: 'error surface leaked internal/vendor token "' + m[0] + '"',
        });
        errorLeakFound = true;
        break;
      }
    }
    if (!errorLeakFound && mainText) {
      measurements += 1;
      const m = mainText.match(MAIN_CRASH_RE);
      if (m) {
        findings.push({
          probe: 'semantic.error_hygiene',
          severity: 'high',
          target: 'main',
          detail: 'main view leaked crash/secret token "' + m[0] + '"',
        });
      }
    }

    return {
      scene: ${JSON.stringify(scene)},
      vw,
      vh,
      style: document.documentElement.getAttribute('data-style'),
      theme: document.documentElement.getAttribute('data-theme'),
      measurements,
      findings,
    };
  })()`)
  return payload
}

export function findingKey(scene, finding) {
  return `${scene}|${finding.probe}|${finding.target}`
}

export function compareAgainstBaseline(sceneResults, baseline = { allowedFindings: [] }) {
  const allowed = new Set(Array.isArray(baseline.allowedFindings) ? baseline.allowedFindings : [])
  const unexpected = []
  const seenKeys = new Set()

  for (const res of sceneResults) {
    for (const f of res.findings) {
      const key = findingKey(res.scene, f)
      seenKeys.add(key)
      if (!allowed.has(key)) {
        unexpected.push({ scene: res.scene, key, ...f })
      }
    }
  }
  const staleBaselineKeys = [...allowed].filter((k) => !seenKeys.has(k))
  return {
    ok: unexpected.length === 0,
    unexpected,
    staleBaselineKeys,
  }
}

export const CANARY_MUTATIONS = [
  {
    probe: 'viewport.overflow',
    inject: `(() => {
      const el = document.createElement('div');
      el.id = '__ux_canary_el__';
      el.style.cssText = 'position:absolute;top:20px;left:0;width:3000px;height:20px;background:red;';
      document.body.appendChild(el);
    })()`,
  },
  {
    probe: 'text.clip',
    inject: `(() => {
      const h = document.createElement('h2');
      h.id = '__ux_canary_el__';
      h.textContent = '这是一段极长的标题文字用于触发水平截断金丝雀检测';
      h.style.cssText = 'position:fixed;top:60px;left:60px;width:40px;white-space:nowrap;overflow:hidden;z-index:9999;background:#fff;color:#000;';
      document.body.appendChild(h);
    })()`,
  },
  {
    probe: 'text.overlap',
    inject: `(() => {
      const w = document.createElement('div');
      w.id = '__ux_canary_el__';
      w.innerHTML = '<p style="position:fixed;top:90px;left:90px;width:160px;height:24px;margin:0;color:#000;background:#fff;z-index:9999">金丝雀重叠文本甲</p><p style="position:fixed;top:94px;left:94px;width:160px;height:24px;margin:0;color:#000;background:#fff;z-index:9999">金丝雀重叠文本乙</p>';
      document.body.appendChild(w);
    })()`,
  },
  {
    probe: 'control.occluded',
    inject: `(() => {
      const w = document.createElement('div');
      w.id = '__ux_canary_el__';
      w.innerHTML = '<button type="button" style="position:fixed;top:140px;left:140px;width:120px;height:40px;z-index:9990;background:#111;color:#fff">被遮挡按钮</button><div style="position:fixed;top:140px;left:140px;width:120px;height:40px;z-index:9999;background:rgba(255,0,0,0.6)">遮罩</div>';
      document.body.appendChild(w);
    })()`,
  },
  {
    probe: 'hit.min_size',
    inject: `(() => {
      const btn = document.createElement('button');
      btn.id = '__ux_canary_el__';
      btn.type = 'button';
      btn.textContent = '小';
      btn.style.cssText = 'position:fixed;top:200px;left:140px;width:12px;height:12px;padding:0;font-size:8px;z-index:9999;background:#111;color:#fff;';
      document.body.appendChild(btn);
    })()`,
  },
  {
    probe: 'contrast.wcag',
    inject: `(() => {
      const p = document.createElement('p');
      p.id = '__ux_canary_el__';
      p.textContent = '低对比度金丝雀文字';
      p.style.cssText = 'position:fixed;top:230px;left:140px;padding:8px;font-size:14px;background:#ffffff;color:#e5e5e5;z-index:9999;';
      document.body.appendChild(p);
    })()`,
  },
  {
    probe: 'media.broken',
    inject: `(() => {
      const img = document.createElement('img');
      img.id = '__ux_canary_el__';
      img.src = '/__nonexistent_canary_image__.png';
      img.style.cssText = 'position:fixed;top:280px;left:140px;width:48px;height:48px;z-index:9999;';
      document.body.appendChild(img);
    })()`,
  },
  {
    probe: 'a11y.interactive',
    inject: `(() => {
      const btn = document.createElement('button');
      btn.id = '__ux_canary_el__';
      btn.type = 'button';
      btn.style.cssText = 'position:fixed;top:340px;left:140px;width:32px;height:32px;z-index:9999;background:#111;';
      document.body.appendChild(btn);
    })()`,
  },
  {
    probe: 'toast.occlusion',
    inject: `(() => {
      const w = document.createElement('div');
      w.id = '__ux_canary_el__';
      w.innerHTML = '<button type="button" style="position:fixed;top:400px;left:140px;width:120px;height:36px;z-index:9990;background:#111;color:#fff">保存设置</button><div data-toast-item="true" style="position:fixed;top:400px;left:140px;width:160px;height:40px;z-index:9999;background:#222;color:#fff">遮挡提示</div>';
      document.body.appendChild(w);
    })()`,
  },
  {
    probe: 'semantic.placeholder_text',
    inject: `(() => {
      const host = document.querySelector('main') || document.body;
      const s = document.createElement('span');
      s.id = '__ux_canary_el__';
      s.textContent = '盘面评分 NaN (undefined)';
      s.style.cssText = 'position:fixed;top:440px;left:140px;z-index:9999;background:#fff;color:#000;padding:4px;';
      host.appendChild(s);
    })()`,
  },
  {
    probe: 'semantic.domain_integrity',
    inject: `(() => {
      const host = document.querySelector('main') || document.body;
      const d = document.createElement('div');
      d.id = '__ux_canary_el__';
      d.textContent = '空宫 空宫 空宫 空宫 空宫 空宫 空宫 空宫 空宫';
      d.style.cssText = 'position:fixed;top:470px;left:140px;z-index:9999;background:#fff;color:#000;padding:4px;';
      host.appendChild(d);
    })()`,
  },
  {
    probe: 'semantic.error_hygiene',
    inject: `(() => {
      const t = document.createElement('div');
      t.id = '__ux_canary_el__';
      t.setAttribute('data-toast-item', 'true');
      t.textContent = 'OpenCode Go network failure: ECONNRESET (DEEPSEEK_API_KEY)';
      t.style.cssText = 'position:fixed;top:500px;left:140px;z-index:9999;background:#500;color:#fff;padding:6px;';
      document.body.appendChild(t);
    })()`,
  },
]

export async function runCanarySuite(cdp) {
  const results = []
  for (const canary of CANARY_MUTATIONS) {
    await cdp.evaluate(canary.inject)
    await cdp.waitFrames(2)
    if (canary.probe === 'media.broken') {
      await new Promise((r) => setTimeout(r, 150))
    }
    const probeRes = await runUxProbes(cdp, { scene: `canary:${canary.probe}` })
    await cdp.evaluate(`(() => { document.getElementById('__ux_canary_el__')?.remove(); })()`)
    await cdp.waitFrames(1)
    const caught = probeRes.findings.some((f) => f.probe === canary.probe)
    results.push({
      probe: canary.probe,
      expectedRed: true,
      caught,
      matchedCount: probeRes.findings.filter((f) => f.probe === canary.probe).length,
    })
  }
  return results
}
