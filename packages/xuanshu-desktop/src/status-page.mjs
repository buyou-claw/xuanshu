/**
 * 玄枢 v2 桌面壳自持状态页（无外部 CDN，遵循宣纸浅色 / 墨玉深色令牌）。
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function phaseCopy({ phase, attempt, maxAttempts, nextRetryMs, title, message }) {
  if (phase === 'restarting') {
    const progress = Number.isFinite(attempt) && Number.isFinite(maxAttempts)
      ? `第 ${attempt} / ${maxAttempts} 次重试`
      : '正在重试'
    const waitHint = Number.isFinite(nextRetryMs) && nextRetryMs > 0
      ? `，将在 ${(nextRetryMs / 1000).toFixed(nextRetryMs >= 1000 ? 1 : 2)} 秒后尝试重连`
      : ''
    return {
      heading: title || '本地服务中断，正在自动重试…',
      body: message || `玄枢桌面壳正在尝试恢复本地服务（${progress}${waitHint}）。`,
      tone: 'warning',
      showActions: true,
      spinner: true,
    }
  }
  if (phase === 'failed') {
    return {
      heading: title || '无法启动玄枢本地服务（已停止重试）',
      body: message || '连续启动失败已达到重试上限。请查看原因或日志路径后手动重新启动服务。',
      tone: 'danger',
      showActions: true,
      spinner: false,
    }
  }
  if (phase === 'stopped') {
    return {
      heading: title || '玄枢本地服务已停止',
      body: message || '你可以点击下方按钮重新启动本地服务，或退出桌面应用。',
      tone: 'neutral',
      showActions: true,
      spinner: false,
    }
  }
  return {
    heading: title || '正在启动玄枢本地服务…',
    body: message || '正在准备本地回环服务与数据目录，完成后将自动进入界面。',
    tone: 'brand',
    showActions: false,
    spinner: true,
  }
}

export function renderStatusPageHtml({
  phase = 'starting',
  title,
  message,
  detail,
  logPath,
  attempt,
  maxAttempts,
  nextRetryMs,
} = {}) {
  const copy = phaseCopy({ phase, attempt, maxAttempts, nextRetryMs, title, message })
  const detailBlock = detail
    ? `<pre class="detail">${escapeHtml(detail)}</pre>`
    : ''
  const logBlock = logPath
    ? `<div class="meta">日志路径：<code>${escapeHtml(logPath)}</code></div>`
    : ''
  const actionsBlock = copy.showActions
    ? `<div class="actions">
        <button type="button" class="btn primary" id="retry-btn">重新启动服务</button>
        <button type="button" class="btn secondary" id="quit-btn">退出玄枢</button>
      </div>`
    : ''
  const indicator = copy.spinner
    ? '<span class="spinner" aria-hidden="true"></span>'
    : `<span class="dot dot-${copy.tone}" aria-hidden="true"></span>`

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" />
<title>${escapeHtml(copy.heading)} · 玄枢</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f7f5f0;
    --surface: #fdfcfa;
    --subtle: #f2efe9;
    --border: rgba(34, 38, 48, 0.12);
    --text: #1a1d24;
    --secondary: #4e5462;
    --tertiary: #737988;
    --brand: #2f3a5c;
    --brand-hover: #252e4a;
    --on-brand: #fdfcfa;
    --warning: #9b5b10;
    --danger: #a1352b;
    --danger-bg: #fbedeb;
    --danger-border: #ecc6c2;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #111317;
      --surface: #1a1d24;
      --subtle: #20242c;
      --border: rgba(255, 255, 255, 0.11);
      --text: #eceef2;
      --secondary: #b1b6c2;
      --tertiary: #848a98;
      --brand: #a3b0e0;
      --brand-hover: #b8c3ea;
      --on-brand: #101218;
      --warning: #ebb254;
      --danger: #e88479;
      --danger-bg: rgba(232, 132, 121, 0.13);
      --danger-border: rgba(232, 132, 121, 0.3);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: var(--bg);
    color: var(--text);
    font-family: "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif;
  }
  .card {
    width: 100%;
    max-width: 520px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 28px 30px;
    box-shadow: 0 2px 12px rgba(20, 22, 28, 0.06);
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 18px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--secondary);
  }
  .spinner {
    width: 14px;
    height: 14px;
    border-radius: 999px;
    border: 2px solid var(--border);
    border-top-color: var(--brand);
    animation: spin 0.9s linear infinite;
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: var(--secondary);
  }
  .dot-danger { background: var(--danger); }
  .dot-warning { background: var(--warning); }
  .dot-brand { background: var(--brand); }
  @keyframes spin { to { transform: rotate(360deg); } }
  h1 {
    margin: 0 0 10px;
    font-family: "Songti SC", "Noto Serif SC", "STSong", Georgia, serif;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.35;
  }
  p {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.65;
    color: var(--secondary);
  }
  .detail {
    margin: 16px 0 0;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--danger-bg);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    font-family: "JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace;
    font-size: 12px;
    line-height: 1.55;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .meta {
    margin-top: 14px;
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--subtle);
    color: var(--tertiary);
    font-size: 12px;
    word-break: break-all;
  }
  .meta code {
    color: var(--secondary);
    font-family: "JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace;
  }
  .actions {
    display: flex;
    gap: 10px;
    margin-top: 22px;
  }
  .btn {
    appearance: none;
    border-radius: 10px;
    padding: 9px 16px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text);
  }
  .btn.primary {
    background: var(--brand);
    border-color: var(--brand);
    color: var(--on-brand);
  }
  .btn.primary:hover { background: var(--brand-hover); }
  .btn.secondary:hover { background: var(--subtle); }
  .btn:disabled { opacity: 0.6; cursor: default; }
</style>
</head>
<body>
  <main class="card" role="status" aria-live="polite">
    <div class="brand">${indicator}<span>玄枢桌面壳</span></div>
    <h1>${escapeHtml(copy.heading)}</h1>
    <p>${escapeHtml(copy.body)}</p>
    ${detailBlock}
    ${logBlock}
    ${actionsBlock}
  </main>
  <script>
    (function () {
      var bridge = window.xuanshuDesktop;
      var retryBtn = document.getElementById('retry-btn');
      var quitBtn = document.getElementById('quit-btn');
      if (retryBtn && bridge && typeof bridge.retryServer === 'function') {
        retryBtn.addEventListener('click', function () {
          retryBtn.disabled = true;
          Promise.resolve(bridge.retryServer()).catch(function () {
            retryBtn.disabled = false;
          });
        });
      }
      if (quitBtn && bridge && typeof bridge.quitApp === 'function') {
        quitBtn.addEventListener('click', function () {
          quitBtn.disabled = true;
          Promise.resolve(bridge.quitApp()).catch(function () {
            quitBtn.disabled = false;
          });
        });
      }
    })();
  </script>
</body>
</html>`
}

export function buildStatusPageUrl(options = {}) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(renderStatusPageHtml(options))}`
}
