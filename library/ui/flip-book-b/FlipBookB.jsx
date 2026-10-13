import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DEFAULTS, footprint, leafPose, leafTransform } from './lib/pose.js'
import { derivePageRatio, paginate } from './lib/paginate.js'
import './FlipBookB.css'

// 拖过 1.4 个页宽算翻一页。抓着右页外沿一路拖到左页外沿是 2 个页宽,
// 按 2 算手感偏重(要拖满才翻完),按 1 又太飘。
const DRAG_SPAN = 1.4
// 按下到抬起位移不到这么多就算「点」,不算「拖」
const CLICK_SLOP = 5
// 松手时甩得够快,不看拖了多远,直接按方向翻过去(px/ms)
const FLICK_SPEED = 0.45
// 松手前这么久之内还在动,才算数
const FLICK_FRESH_MS = 80
// 第一页往前、最后一页往后还能拽出多少页 —— 拽得动但拽不走
const OVERSHOOT = 0.12
// 录屏里一页大约 9–10 帧(30fps)
const TURN_MS = 360

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
const easeOut = (k) => 1 - Math.pow(1 - k, 3)

function rubber(v, lo, hi) {
  if (v < lo) return lo - OVERSHOOT * (1 - Math.exp((v - lo) / (OVERSHOOT * 3)))
  if (v > hi) return hi + OVERSHOOT * (1 - Math.exp((hi - v) / (OVERSHOOT * 3)))
  return v
}

const prefersStill = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

// 样式只在值变了的时候写。一帧里十几张硬页,大多数的遮挡层级和露哪一面都没变。
function put(leaf, key, node, prop, value) {
  if (!node || leaf.cache[key] === value) return
  leaf.cache[key] = value
  node.style[prop] = value
}

export default function FlipBookB({
  images = [],
  pageRatio = 'auto',
  page,
  onPageChange,
  fit = 'cover',
  stackSize = DEFAULTS.stackSize,
  showControls = true,
  hint = 'DRAG, CLICK, OR USE ARROW KEYS',
  className = '',
}) {
  const rootRef = useRef(null)
  const stageRef = useRef(null)
  // 每张硬页一格:{ root, front, back, crease, cast, dim, cache }
  const leafEls = useRef([])

  const [sized, setSized] = useState(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [index, setIndex] = useState(0)

  // 调用方十有八九会内联写 images={[...]},每次渲染都是新数组,所以按内容取键。
  // 用到的三个字段都得进键 —— 漏了 alt 的话,只改替代文字会被这层缓存吞掉。
  const items = useMemo(
    () => images.map((it) => (typeof it === 'string' ? { src: it } : { ...it })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(images.map((it) => (typeof it === 'string' ? it : [it.src, it.spread, it.alt])))],
  )

  // ── 图片尺寸:尺寸表齐了才排页,否则先按错的比例排一次、加载完再跳一次 ──
  useEffect(() => {
    let cancelled = false
    if (items.length === 0) {
      setSized([])
      return
    }
    Promise.all(
      items.map(
        (it) =>
          new Promise((resolve) => {
            const img = new Image()
            img.onload = () => resolve({ ...it, w: img.naturalWidth, h: img.naturalHeight })
            img.onerror = () => resolve({ ...it, w: 0, h: 0 })
            img.src = it.src
          }),
      ),
    ).then((list) => {
      if (!cancelled) setSized(list)
    })
    return () => {
      cancelled = true
    }
  }, [items])

  const ratio = useMemo(
    () => (typeof pageRatio === 'number' ? pageRatio : sized ? derivePageRatio(sized) : 0.7),
    [pageRatio, sized],
  )
  const spreads = useMemo(() => (sized ? paginate(sized, { pageRatio: ratio }) : []), [sized, ratio])

  // S 个跨页 = S + 1 张硬页。第 i 张的正面是上一个跨页的右页,背面是这一个跨页的左页;
  // 最前一张没有正面、最后一张没有背面,那两面是纸色。
  const leaves = useMemo(() => {
    if (spreads.length === 0) return []
    return Array.from({ length: spreads.length + 1 }, (_, i) => ({
      front: i > 0 ? spreads[i - 1].right : null,
      back: i < spreads.length ? spreads[i].left : null,
    }))
  }, [spreads])

  const total = spreads.length
  const last = Math.max(0, total - 1)

  const cfg = useMemo(() => ({ ...DEFAULTS, stackSize: Math.max(1, stackSize) }), [stackSize])
  const fp = useMemo(() => footprint(cfg), [cfg])

  // ── 容器尺寸 ────────────────────────────────────────────────────────
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    // 先同步量一次:ResizeObserver 的首帧回调要等一帧渲染,有些环境里那一帧永远不来
    const r0 = el.getBoundingClientRect()
    setBox({ w: r0.width, h: r0.height })
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setBox({ w: width, h: height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ── 页宽:从「这套姿态最多占多大地方」反推,保证叠页和立起来的那张都不出框 ──
  const geom = useMemo(() => {
    const pad = 20
    const availW = box.w - pad * 2
    const availH = box.h - pad * 2 - (showControls ? 64 : 0)
    if (availW <= 0 || availH <= 0) return { pageW: 0, pageH: 0, stageW: 0, stageH: 0 }
    const pageW = Math.min(availW / (2 * fp.halfWidth), (availH / fp.heightScale) * ratio)
    return {
      pageW,
      pageH: pageW / ratio,
      stageW: pageW * 2 * fp.halfWidth,
      stageH: (pageW / ratio) * fp.heightScale,
    }
  }, [box, fp, ratio, showControls])

  // ── 运行时状态:全部走 ref,一帧都不过 React ─────────────────────────
  const run = useRef({ p: 0, target: 0, raf: 0, moving: false, drag: null, shown: 0, reported: 0 })
  const live = useRef({ geom, cfg, last, onPageChange })
  live.current = { geom, cfg, last, onPageChange }

  // 把整本书摆成进度 p 的样子。同步执行,拖动时直接在 pointermove 里调。
  const apply = useCallback((p) => {
    // 容器宽度为 0 时拖动会除出 NaN / Infinity,一旦记下来整本书就再也摆不回去了
    if (!Number.isFinite(p)) return
    const r = run.current
    const { geom: g, cfg: c, last: l } = live.current
    r.p = p
    if (!g.pageW) return

    const els = leafEls.current
    for (let i = 0; i < els.length; i++) {
      const leaf = els[i]
      if (!leaf || !leaf.root) continue
      const pose = leafPose(i - p, c)
      if (pose.hidden) {
        put(leaf, 'vis', leaf.root, 'visibility', 'hidden')
        continue
      }
      put(leaf, 'vis', leaf.root, 'visibility', 'visible')
      put(leaf, 'tf', leaf.root, 'transform', leafTransform(pose, g.pageW, c))
      put(leaf, 'z', leaf.root, 'zIndex', String(pose.order))
      // 不用 backface-visibility(那要 preserve-3d):过 90° 时手动换面
      const front = pose.face === 'front'
      put(leaf, 'ff', leaf.front, 'visibility', front ? 'inherit' : 'hidden')
      put(leaf, 'fb', leaf.back, 'visibility', front ? 'hidden' : 'inherit')
      put(leaf, 'dim', leaf.dim, 'opacity', pose.dim.toFixed(3))
      put(leaf, 'cast', leaf.cast, 'opacity', pose.cast.toFixed(3))
      put(leaf, 'crease', leaf.crease, 'opacity', pose.crease.toFixed(3))
    }

    const shown = clamp(Math.round(p), 0, l)
    if (shown !== r.shown) {
      r.shown = shown
      setIndex(shown)
    }
  }, [])

  const stop = useCallback(() => {
    const r = run.current
    if (r.raf) cancelAnimationFrame(r.raf)
    r.raf = 0
    r.moving = false
  }, [])

  const land = useCallback(
    (target) => {
      const r = run.current
      stop()
      apply(target)
      r.target = target
      if (target !== r.reported) {
        r.reported = target
        const cb = live.current.onPageChange
        if (cb) cb(target)
      }
    },
    [apply, stop],
  )

  const animateTo = useCallback(
    (target, ease = easeInOut) => {
      const r = run.current
      stop()
      const from = r.p
      const dist = Math.abs(target - from)
      r.target = target
      if (dist < 1e-4 || prefersStill()) {
        land(target)
        return
      }
      // 距离越长越久,但不成正比:一口气翻九页不该等上三秒
      const dur = clamp(TURN_MS * Math.pow(dist, 0.6), 140, 900)
      const t0 = performance.now()
      r.moving = true
      const step = (now) => {
        const k = clamp((now - t0) / dur, 0, 1)
        if (k >= 1) {
          land(target)
          return
        }
        apply(from + (target - from) * ease(k))
        r.raf = requestAnimationFrame(step)
      }
      r.raf = requestAnimationFrame(step)
    },
    [apply, land, stop],
  )

  // 连按、连点时从「正要去的那页」接着数,不是从画面上此刻的位置 ——
  // 否则第二下落在前半程,四舍五入回到出发页,两下只翻一页。
  // heading 是给指针用的:按下那一刻动画已经被停掉了,要去的页得由它带过来。
  const turn = useCallback(
    (dir, heading) => {
      const r = run.current
      const chained = heading != null || r.moving
      const base = heading != null ? heading : r.moving ? r.target : Math.round(r.p)
      const target = clamp(base + dir, 0, live.current.last)
      animateTo(target, chained ? easeOut : easeInOut)
    },
    [animateTo],
  )

  // ── 尺寸、内容、参数变了:按当前进度重摆一次 ─────────────────────────
  useLayoutEffect(() => {
    leafEls.current.length = leaves.length
    const r = run.current
    if (r.p > last || r.target > last) {
      // 图片变少了,此刻所在的页或正要去的页已经不存在。落到新的末页,并且要告诉外面 ——
      // 不说的话外面记的还是旧页码,以后再翻回那个页码时两边对得上,回调就不响了。
      land(last)
    } else {
      apply(r.p)
    }
  }, [apply, land, leaves, geom, cfg, last])

  // ── 受控页码。整数播动画过去,小数直接摆成翻到一半的样子 ────────────
  const ready = geom.pageW > 0 && leaves.length > 0
  const synced = useRef({ done: false, page: undefined })
  useEffect(() => {
    if (!ready) return
    const first = !synced.current.done
    // 只认 page 自己变了。这个 effect 还依赖 last(夹范围要用),图片数量一变它就会重跑;
    // 不拦的话,外面一直给着 page={0}、用户自己翻到第三面,加一张图就被拽回第一面。
    if (!first && Object.is(synced.current.page, page)) return
    synced.current = { done: true, page }
    if (typeof page !== 'number' || Number.isNaN(page)) return
    // 外面改页码时手里正拖着:以外面为准,这次拖动作废。
    // 不作废的话下一次 pointermove 会按拖动起点把书摆回去,两边来回抢。
    run.current.drag = null
    const target = clamp(page, 0, last)
    if (Number.isInteger(target)) {
      // 外面给的页码不算「翻到了新的一页」,不回报
      run.current.reported = target
      if (first) land(target)
      else animateTo(target)
    } else {
      stop()
      run.current.target = target
      apply(target)
    }
  }, [page, ready, last, animateTo, apply, land, stop])

  useEffect(() => stop, [stop])

  // ── 指针 ────────────────────────────────────────────────────────────
  const onPointerDown = useCallback(
    (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      if (!live.current.geom.pageW || run.current.drag) return
      const heading = run.current.moving ? run.current.target : null
      stop()
      run.current.drag = {
        id: e.pointerId,
        heading,
        x0: e.clientX,
        p0: run.current.p,
        moved: 0,
        vx: 0,
        lastX: e.clientX,
        lastT: e.timeStamp,
      }
      try {
        stageRef.current.setPointerCapture(e.pointerId)
      } catch {
        // 合成事件没有真实指针可捕获,不影响拖动本身
      }
      if (rootRef.current) rootRef.current.focus({ preventScroll: true })
    },
    [stop],
  )

  const onPointerMove = useCallback(
    (e) => {
      const d = run.current.drag
      if (!d || e.pointerId !== d.id) return
      const dx = e.clientX - d.x0
      d.moved = Math.max(d.moved, Math.abs(dx))
      const dt = Math.max(1, e.timeStamp - d.lastT)
      d.vx = (e.clientX - d.lastX) / dt
      d.lastX = e.clientX
      d.lastT = e.timeStamp
      if (d.moved < CLICK_SLOP) return
      const { geom: g, last: l } = live.current
      if (!g.pageW) return
      apply(rubber(d.p0 - dx / (DRAG_SPAN * g.pageW), 0, l))
    },
    [apply],
  )

  const endDrag = useCallback(
    (e, cancelled) => {
      const d = run.current.drag
      if (!d || e.pointerId !== d.id) return
      run.current.drag = null
      const l = live.current.last

      if (d.moved < CLICK_SLOP) {
        if (cancelled) {
          // 没拖动就被系统收走了(触屏上被判成竖向滚动就是这样)。按下那一刻动画已经停了,
          // 要是正翻到一半,得把这一页走完,不能把书晾在半页上。
          animateTo(clamp(d.heading != null ? d.heading : Math.round(run.current.p), 0, l), easeOut)
          return
        }
        const rect = stageRef.current.getBoundingClientRect()
        turn(e.clientX > rect.left + rect.width / 2 ? 1 : -1, d.heading)
        return
      }

      const p = run.current.p
      let target = Math.round(p)
      // 往左甩是往后翻。速度是最后一次移动时记下的 —— 人要是拖完又按着停了一会儿才松手,
      // 那个数早就不作数了,不能还按「甩」算。
      const flung = !cancelled && e.timeStamp - d.lastT < FLICK_FRESH_MS && Math.abs(d.vx) > FLICK_SPEED
      if (flung) target = d.vx < 0 ? Math.ceil(p) : Math.floor(p)
      animateTo(clamp(target, 0, l), easeOut)
    },
    [animateTo, turn],
  )

  const onPointerUp = useCallback((e) => endDrag(e, false), [endDrag])
  const onPointerCancel = useCallback((e) => endDrag(e, true), [endDrag])

  // 只认自己有焦点时的按键。挂在 window 上的话,同一页放两本会一起翻。
  const onKeyDown = useCallback(
    (e) => {
      if (e.key === 'ArrowRight') turn(1)
      else if (e.key === 'ArrowLeft') turn(-1)
      else if (e.key === 'Home') animateTo(0)
      else if (e.key === 'End') animateTo(live.current.last)
      else return
      e.preventDefault()
    },
    [animateTo, turn],
  )

  // ── 渲染 ────────────────────────────────────────────────────────────
  const { pageW, pageH, stageW, stageH } = geom

  const leafNodes = useMemo(() => {
    const part = (i, key) => (el) => {
      const leaf = leafEls.current[i] || (leafEls.current[i] = { cache: {} })
      // 节点换了,上次写过什么就不作数了
      if (key === 'root' && el && leaf.root !== el) leaf.cache = {}
      leaf[key] = el
    }

    const face = (f) => {
      if (!f) return null
      if (f.part === 'full') {
        return <img className="fbb-img" src={f.src} alt={f.alt} draggable="false" />
      }
      // 跨页图:按两页宽摆好,再左右偏移各露一半
      return (
        <div className="fbb-half" style={{ width: pageW * 2, left: f.part === 'left' ? 0 : -pageW }}>
          <img className="fbb-img" src={f.src} alt={f.alt} draggable="false" />
        </div>
      )
    }

    return leaves.map((leaf, i) => (
      <div className="fbb-leaf" key={i} ref={part(i, 'root')}>
        <div className="fbb-face" ref={part(i, 'front')}>
          {face(leaf.front)}
        </div>
        <div className="fbb-face" ref={part(i, 'back')}>
          {/* 硬页转过 90° 之后整张是镜像的,背面的内容先反过来一次抵消掉 */}
          <div className="fbb-mirror">{face(leaf.back)}</div>
        </div>
        <div className="fbb-crease" ref={part(i, 'crease')} />
        <div className="fbb-cast" ref={part(i, 'cast')} />
        <div className="fbb-dim" ref={part(i, 'dim')} />
        <div className="fbb-rim" />
      </div>
    ))
  }, [leaves, pageW])

  return (
    <div
      className={`fbb ${className}`}
      ref={rootRef}
      data-fit={fit}
      tabIndex={0}
      role="group"
      aria-label={total > 0 ? `翻页书,第 ${index + 1} 面,共 ${total} 面` : '翻页书'}
      onKeyDown={onKeyDown}
    >
      <div
        className="fbb-stage"
        ref={stageRef}
        style={{ width: stageW, height: stageH }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {ready && (
          <>
            <div
              className="fbb-floor"
              style={{
                width: pageW * 2.3,
                height: pageH * 0.36,
                left: stageW / 2 - pageW * 1.07,
                top: stageH / 2 + pageH * 0.34,
              }}
            />
            {/* 这个盒子的左边缘就是书脊。所有硬页都铺满它、共用同一个 transform-origin,
                各自的 perspective() 才是同一个镜头 —— 外移和后退只写在 transform 里,不靠 left。 */}
            <div
              className="fbb-book"
              style={{
                width: pageW,
                height: pageH,
                left: stageW / 2,
                top: (stageH - pageH) / 2,
                '--fbb-r': `${(pageW * 0.045).toFixed(1)}px`,
              }}
            >
              {leafNodes}
            </div>
          </>
        )}
      </div>

      {showControls && total > 0 && (
        <div className="fbb-controls">
          <button
            className="fbb-arrow"
            onClick={() => turn(-1)}
            disabled={index === 0}
            aria-label="上一页"
          >
            &lsaquo;
          </button>
          <div className="fbb-meta">
            <div className="fbb-counter">
              {pad(index + 1)} / {pad(total)}
            </div>
            {hint && <div className="fbb-hint">{hint}</div>}
          </div>
          <button
            className="fbb-arrow"
            onClick={() => turn(1)}
            disabled={index >= last}
            aria-label="下一页"
          >
            &rsaquo;
          </button>
        </div>
      )}
    </div>
  )
}

function pad(n) {
  return String(n).padStart(2, '0')
}
