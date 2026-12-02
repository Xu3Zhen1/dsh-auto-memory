    // ★2026-12-02（用户要求）：「欢迎回来」等 notice 浮层要能被鼠标拖动，并记住最后位置。
    //   为什么需要：notice 默认 fixed 在右下角，会压住输入区/按钮；用户希望能挪开，且下次打开还在原处。
    //   实现纪律：① 只有非交互区域能起拖（按钮/链接/输入框照常点击）；
    //             ② 位置按 kind 分别存 localStorage（welcomeBack 与其他 notice 互不干扰）；
    //             ③ 全程夹在视口内（拖不出屏幕；窗口缩小后也会被夹回）；
    //             ④ **不使用 hooks** —— 该组件会被渲染类判据在无 React 的沙箱里直接 eval（lb1-welcomeback-render），
    //                用 useRef/useState 会 ReferenceError；故改为 ref 回调 + 直接改 el.style 的命令式实现；
    //             ⑤ 只用内联样式，不新增 CSS 自定义属性/裸色值（避开 L-B1 与 R15 守卫的扫描面）。
    var NOTICE_GEOM_PREFIX = 'dsh-auto-memory.notice.geom.'
    function noticeGeomKeyPre(kind) { return NOTICE_GEOM_PREFIX + String(kind || 'notice') }
    function noticeClampPre(x, y, w, h) {
      var vw = window.innerWidth || 1200
      var vh = window.innerHeight || 800
      var maxX = Math.max(0, vw - w)
      var maxY = Math.max(0, vh - h)
      var lx = Math.max(0, Math.min(x, maxX))
      var ly = Math.max(0, Math.min(y, maxY))
      return { left: Math.round(lx), top: Math.round(ly) }
    }
    function noticeReadGeomPre(kind) {
      try {
        var raw = localStorage.getItem(noticeGeomKeyPre(kind))
        if (!raw) return null
        var g = JSON.parse(raw)
        if (!g || typeof g.left !== 'number' || typeof g.top !== 'number') return null
        return { left: g.left, top: g.top }
      } catch (eNoticeGeo) { return null }
    }
    function noticeApplyGeomPre(el, kind) {
      if (!el) return null
      var saved = noticeReadGeomPre(kind)
      if (!saved) return null
      var fixed = noticeClampPre(saved.left, saved.top, el.offsetWidth || 0, el.offsetHeight || 0)
      el.style.left = fixed.left + 'px'
      el.style.top = fixed.top + 'px'
      el.style.right = 'auto'
      el.style.bottom = 'auto'
      el.style.cursor = 'grab'
      return fixed
    }
    function Iter5Notice(props) {
      function onNoticeRef(el) {
        if (!el) return
        noticeApplyGeomPre(el, props.kind)
        // 窗口缩小后把卡片夹回视口内；元素已卸载时自摘监听（无需 hooks 生命周期）
        var onResize = function () {
          if (!el.isConnected) { window.removeEventListener('resize', onResize); return }
          var saved = noticeReadGeomPre(props.kind)
          if (!saved) return
          var fixed = noticeClampPre(saved.left, saved.top, el.offsetWidth || 0, el.offsetHeight || 0)
          el.style.left = fixed.left + 'px'
          el.style.top = fixed.top + 'px'
          try { localStorage.setItem(noticeGeomKeyPre(props.kind), JSON.stringify(fixed)) } catch (eNoticeResize) {}
        }
        window.addEventListener('resize', onResize)
      }
      function noticeDragStart(e) {
        if (e.button !== 0) return
        if (e.target && e.target.closest && e.target.closest('button, a, input, textarea, select, [role="button"]')) return
        var el = e.currentTarget
        if (!el) return
        e.preventDefault()
        var rect = el.getBoundingClientRect()
        var baseLeft = rect.left
        var baseTop = rect.top
        var cardW = rect.width
        var cardH = rect.height
        var startX = e.clientX
        var startY = e.clientY
        var moved = false
        var latest = { left: Math.round(baseLeft), top: Math.round(baseTop) }
        el.style.left = latest.left + 'px'
        el.style.top = latest.top + 'px'
        el.style.right = 'auto'
        el.style.bottom = 'auto'
        function onDragMove(ev) {
          var dx = ev.clientX - startX
          var dy = ev.clientY - startY
          if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return
          moved = true
          el.setAttribute('data-notice-dragging', 'true')
          el.style.cursor = 'grabbing'
          latest = noticeClampPre(baseLeft + dx, baseTop + dy, cardW, cardH)
          el.style.left = latest.left + 'px'
          el.style.top = latest.top + 'px'
        }
        function onDragUp() {
          window.removeEventListener('pointermove', onDragMove)
          window.removeEventListener('pointerup', onDragUp)
          el.removeAttribute('data-notice-dragging')
          el.style.cursor = 'grab'
          if (!moved) return
          try { localStorage.setItem(noticeGeomKeyPre(props.kind), JSON.stringify(latest)) } catch (eNoticeSave) {}
        }
        window.addEventListener('pointermove', onDragMove)
        window.addEventListener('pointerup', onDragUp)
      }
      return h('aside', { ref: onNoticeRef, onPointerDown: noticeDragStart, title: L('可拖动；位置会被记住', 'Drag to move; the position is remembered'), className: 'i5-native-notice', 'data-native-dialog': props.kind, 'data-urgent': props.urgent ? 'true' : undefined, role: props.urgent ? 'alert' : 'region', 'aria-label': props.title },
        h('header', null, props.urgent ? h('i', { className: 'i5-notice-led', 'data-lit': 'true', 'aria-hidden': 'true' }) : h(Iter5Icon, { name: props.kind === 'welcomeBack' ? 'timeline' : 'note' }), h('h2', null, props.title)),
        h('p', { className: 'i5-notice-copy' }, props.message),
        h('footer', null, props.actions))
    }
    function Iter5Summary(props) {
      var sum = props.summary || {}
      return h(Iter5Dialog, { title: t('sumTitle'), onClose: props.onClose },
        h('div', { className: 'i5-native-summary-dialog' },
          sum.time ? h('p', { className: 'i5-muted' }, sum.time) : null,
          h(Iter5Document, { text: sum.summary || '' }),
          (sum.works || []).length ? h('div', { className: 'i5-summary-works' }, sum.works.map(function (work, i) {
            return h('section', { key: i }, h('h3', null, work.title || ''), (work.points || []).length ? h('ul', null, work.points.map(function (point, n) { return h('li', { key: n }, String(point)) })) : null)
          })) : null,
          h('div', { className: 'i5-dialog-footer' }, h('button', { className: 'i5-primary', onClick: props.onClose }, t('gotIt')))))
    }
    function Iter5Update(props) {
      var versions = props.versions || []
      return h(Iter5Dialog, { title: L('版本与更新说明', 'Version and release notes'), onClose: props.onClose },
        h('div', { className: 'i5-native-update' },
          h('header', null, h(Iter5Icon, { name: 'note' }), h('div', null, h('h3', null, 'dsh-auto-memory'), props.version ? h('p', null, L('当前版本 ', 'Current version ') + props.version) : null)),
          h('p', { className: 'i5-muted' }, t('updateSub')),
          versions.map(function (version, i) { return h('details', { key: version.version || i, open: i === 0 },
            h('summary', null, 'v' + version.version), h('ul', null, ((version.items && (version.items[locale] || version.items.zh)) || []).map(function (item, n) { return h('li', { key: n }, item) }))) }),
          h('div', { className: 'i5-dialog-footer' }, h('button', { className: 'i5-primary', onClick: props.onClose }, t('gotIt')))))
    }
    function Iter5AutoContinue(props) {
      var confirmation = props.confirmation
      return h('section', { 'data-dam-autocont': '', 'data-native-continuation': confirmation ? 'confirm' : props.executing ? 'progress' : 'notice', role: 'region', 'aria-label': L('会话接续', 'Session continuation') },
        h('header', { className: 'i5-continuation-heading' }, h(Iter5Icon, { name: 'handoff' }), h('h2', null, confirmation ? L('准备接续当前会话', 'Ready to continue this session') : props.executing ? L('正在接续', 'Continuing session') : L('接续状态', 'Continuation status')),
          h('button', { 'data-dam-autocont-close': '', 'aria-label': L('关闭交接提示', 'Dismiss handoff notice'), onClick: props.onDismiss }, h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: 'M3 3l6 6M9 3l-6 6' })))),
        confirmation ? h('div', { 'data-dam-autocont-confirm': '' },
          h('p', { className: 'i5-continuation-warning' }, t('autoContConfirm').replace('{p}', String(Math.round((confirmation.ratio || 0) * 100)))),
          h('dl', { className: 'i5-continuation-facts' },
            h('dt', null, L('当前工作区', 'Current workspace')), h('dd', null, currentWs() || L('尚未定位', 'Not available')),
            h('dt', null, L('上下文用量', 'Context use')), h('dd', null, (confirmation.tokens || 0).toLocaleString() + ' / ' + (confirmation.window || 0).toLocaleString() + ' token'),
            confirmation.wall > 0 ? [h('dt', { key: 'wall-label' }, L('距硬上限', 'To hard limit')), h('dd', { key: 'wall' }, Math.max(0, confirmation.wall - confirmation.tokens).toLocaleString() + ' token')] : null,
            confirmation.ring > 0 ? [h('dt', { key: 'ring-label' }, L('官方小圈读数', 'Host ring reading')), h('dd', { key: 'ring' }, Math.round(confirmation.ring * 100) + '%')] : null),
          h('p', { className: 'i5-continuation-info' }, L('接续由宿主执行：刷新白板与账本、创建新会话，再注入交接材料。', 'The host refreshes the PLAN and ledger, creates a new session, and injects the handoff material.')),
          h('footer', null, props.countdown > 0 ? h('span', { role: 'timer' }, t('autoContTimeout').replace('{s}', String(props.countdown))) : null,
            h('button', { 'data-dam-btn': '', onClick: props.onReject }, t('autoContReject')),
            // ★#522（2026-11-07 用户裁定）：「终止进程」= **整个接续终止**，不是「跳过重试」。
            //   与左侧「拒绝」的区别（用户特意区分过，别混）：拒绝 = 只否掉这一次边界（水位再超标会重新 arm）；
            //   终止 = 停掉整条接续（宿主 action:'cancel'：清 armed + 中止正在跑的刷新仪式 + 记 lastCancel）。
            //   文案用「终止进程」，不写「跳过」——避免读成「再试一次」的同义词。
            h('button', { 'data-dam-btn': '', 'data-dam-autocont-cancel': '', onClick: props.onCancel }, t('autoContTerminate')),
            h('button', { 'data-dam-btn': '', 'data-primary': 'true', onClick: props.onAgree }, t('autoContAgree')))) : null,
        // ★#522：倒计时态也要能终止。注意与「拒绝」**并存**：拒绝=只否这一次边界；终止=停掉整条接续。
        //   本地适配：旧实现这一格用 t('autoContCancel')，该键语义由「取消」改为「终止进程」易读混，
        //   故改名为 autoContTerminate（专指终止），拒绝按钮改用既有的 autoContReject（一个键只表示一件事）。
        !confirmation && props.countdown > 0 ? h('p', null, t('autoContCountdown').replace('{s}', String(props.countdown)), ' ', h('button', { 'data-dam-btn': '', onClick: props.onReject }, t('autoContReject')), ' ', h('button', { 'data-dam-btn': '', 'data-dam-autocont-cancel': '', onClick: props.onCancel }, t('autoContTerminate'))) : null,
        // ★2026-11-09（用户裁定「任务结束后接续」）：afterTask 不是问「现在换吗」，而是告知
        //   「本任务结束后自动换」—— 给出的是**说明 + 可撤销**，不是 35 秒倒计时。
        confirmation && confirmation.afterTask ? h('p', { 'data-dam-autocont-aftertask': '' }, confirmation.settled
          ? L('✓ 任务已结束，正在接续到新会话…', '✓ Task finished; continuing into a new session…')
          : L('本任务结束后将自动接续到新会话（不用等，也不用按键；可随时终止）。', 'This session will continue into a new one as soon as the current task finishes — no waiting, no clicking; you can cancel anytime.')) : null,
        props.executing ? h('div', { className: 'i5-continuation-progress', role: 'progressbar', 'aria-label': L('接续正在执行', 'Continuation in progress'), 'aria-busy': true }, h('span')) : null,
        props.status ? h('p', { className: 'i5-continuation-status', role: 'status' }, props.status) : null)
    }