// 每张硬页的姿态 —— 纯函数模块,不 import 任何东西,不碰 DOM。
//
// 整本书只有一个自由度:进度 p(翻到第几个跨页,可以是小数)。
// 第 i 张硬页拿 d = i − p 进来,出去的是它该摆在哪、转多少、露哪一面。
//
//   d ≥ 1      躺在右边,深度 r = d − 1(0 就是当前右页)
//   d ≤ 0      躺在左边,深度 r = −d   (0 就是当前左页)
//   0 < d < 1  正在翻
//
// 相邻硬页的 d 差 1,所以任何时刻最多一张在翻。
//
// 长度单位一律是「页宽」,组件拿到之后再乘像素。

/**
 * 深度 → 槽位。
 *
 * stackSize 层以内一层一格;再深的不能继续往外排(40 页的书会宽到没边),
 * 全部挤进第 stackSize + 1 格里。用指数逼近而不是直接截断:
 * 衔接处斜率正好是 1,页越过最后一格时速度不变,只是越走越慢。
 */
function slot(r, stackSize) {
  if (r <= stackSize) return r
  return stackSize + 1 - Math.exp(stackSize - r)
}

/**
 * 当前页 ↔ 第一层 这段过渡只占半程:u ≤ 0.5 时原地不动,之后平滑走完。
 *
 * 一次翻页里有两张页在走这段:被盖住的旧页(u: 0 → 1)和露出来的新页(u: 1 → 0)。
 * 如果都匀速走,翻到一半时两张各往外挪了半格,而正在翻的那张恰好立成 90°、
 * 从正面看只剩一条线 —— 书脊处会裂开一道能看见底色的缝。
 *
 * 错开之后:前半程新页先滑到书脊(这时翻的那张还斜在右边,挡着它),
 * 后半程旧页才退下去(翻的那张已经压到左边,挡着它)。两段挪动都躲在翻的那张后面,
 * 翻到正中那一刻左右两页都贴着书脊。左右镜像对称不受影响。
 */
function late(u) {
  if (u <= 0.5) return 0
  const k = (u - 0.5) * 2
  return k * k * (3 - 2 * k)
}

// 遮挡层级。不交给浏览器做 3D 排序 —— 这本书里所有页互不穿插,
// 按深度手排就是对的,而且每个浏览器排出来都一样。
const ORDER_TOP = 2000 // 正在翻的那张
const ORDER_REST = 1000 // 当前两页;每深一层减 10,留出小数深度的余地

export function leafPose(d, cfg) {
  const { tilt, stepX, stepZ, lagZ, stackSize, dimStep, dimMax, turnDim } = cfg

  if (d > 0 && d < 1) {
    const t = 1 - d
    const angle = tilt + (180 - 2 * tilt) * t
    return {
      side: 'turning',
      angle,
      x: 0,
      z: 0,
      face: angle < 90 ? 'front' : 'back',
      order: ORDER_TOP,
      // 用 sin(πt) 而不是 sin(angle):两头必须落到 0,才能和躺着的当前页接上
      dim: turnDim * Math.sin(Math.PI * t),
      cast: 0,
      crease: 1,
      hidden: false,
    }
  }

  const right = d >= 1
  const r = right ? d - 1 : -d
  // 从当前页退到第一层这一段(r: 0 → 1)要同时做三件事:放平、往外挪、往后退
  const settle = r >= 1 ? 1 : late(r)
  // 进了叠页之后一层一格;在那之前跟着 settle 走,不然外移会抢在放平前面
  const s = slot(r >= 1 ? r : settle, stackSize)
  const lift = tilt * (1 - settle)
  const out = stepX * s

  return {
    side: right ? 'right' : 'left',
    angle: right ? lift : 180 - lift,
    // + 0 把 −0 洗成 0:当前左页的外移是 −(0),不洗的话严格相等会把它和 0 判成两个数
    x: (right ? out : -out) + 0,
    // 第一层少退 lagZ:它是紧贴在当前页背后的,不是隔着一整层
    z: -stepZ * (s - lagZ * settle) + 0,
    face: right ? 'front' : 'back',
    order: ORDER_REST - Math.round(r * 10),
    dim: Math.min(dimMax, dimStep * s),
    cast: settle,
    crease: 1 - settle,
    hidden: r > stackSize + 4,
  }
}

/**
 * 这套参数下,书脊一侧最宽会画到多远、最高会放大到几倍(都以页宽 / 页高为 1)。
 * 组件拿它从容器尺寸反推页宽 —— 先知道要占多大地方,才能保证什么都不出框。
 */
export function footprint(cfg) {
  const P = cfg.perspective
  let halfWidth = 0
  const probe = (d) => {
    const p = leafPose(d, cfg)
    const a = (p.angle * Math.PI) / 180
    // 硬页外沿:先绕书脊转,再跟着整页挪。CSS 里 +Z 朝人,所以抬起来是 +sin
    const X = Math.abs(p.x + Math.cos(a))
    const Z = p.z + Math.sin(a)
    halfWidth = Math.max(halfWidth, (X * P) / (P - Z))
  }

  // 翻页段(d: 0 → 1)和放平段(d: 1 → 2)的姿态里有三角函数,极值位置随参数走,只能细扫
  const N = 256
  for (let i = 0; i <= N; i++) {
    probe(i / N)
    probe(1 + i / N)
  }
  // 平躺的叠页:外沿对槽位是分式线性函数,单调,极值只在两端 ——
  // 第一层(上面扫到了)和挤满的最后一格(+40 层之后 e⁻⁴⁰ 已经是 0)
  probe(1 + cfg.stackSize + 40)

  // 翻页段的极值有解析解:外沿投影 cos a × P / (P − sin a) 在 sin a = 1/P 处最大,
  // 值为 P / √(P² − 1)。镜头越近这个峰越尖,固定步长会从它两边跨过去,所以单独补上。
  const peak = (Math.asin(1 / P) * 180) / Math.PI
  if (peak >= cfg.tilt && peak <= 180 - cfg.tilt) {
    halfWidth = Math.max(halfWidth, P / Math.sqrt(P * P - 1))
  }

  // 最高的永远是立到 90° 的那张:外沿正对镜头凑近了一个页宽
  return { halfWidth, heightScale: P / (P - 1) }
}

const px = (v) => `${Math.round(v * 100) / 100}px`

/**
 * 姿态 → CSS transform。
 *
 * 三个函数的顺序不能动:CSS 从右往左作用,所以是「先绕书脊转,再挪到位,最后过镜头」。
 * 每张硬页自己带 perspective() 而不是在父级上设 perspective —— 后者要 preserve-3d 才生效,
 * 那样遮挡就得交给浏览器排。只要所有硬页的盒子和 transform-origin 完全一样,
 * 各自的 perspective() 就是同一个镜头。
 */
export function leafTransform(pose, pageW, cfg) {
  // 取负:rotateY 的正方向是右边往屏幕里去,而翻页是朝人这边立起来
  const deg = Math.round(-pose.angle * 1000) / 1000
  return (
    `perspective(${px(cfg.perspective * pageW)}) ` +
    `translate3d(${px(pose.x * pageW)}, 0px, ${px(pose.z * pageW)}) ` +
    `rotateY(${deg}deg)`
  )
}

/**
 * 默认参数。照着一段 592px 宽的录屏量出来的起点,再对着帧调过。
 * 怎么量的见 docs/superpowers/specs/2026-10-13-flip-book-b-design.md。
 */
export const DEFAULTS = {
  tilt: 24, // 当前两页各自朝人抬起多少度
  stepX: 0.21, // 叠页每深一层往外错开多少
  stepZ: 0.39, // 每深一层往后退多少
  lagZ: 0.54, // 第一层少退多少(它紧贴在当前页背后)
  perspective: 7.8, // 镜头离纸面多远
  stackSize: 6, // 每侧最多排开几层
  dimStep: 0.035, // 每深一层压暗多少
  dimMax: 0.26,
  turnDim: 0.14, // 翻到正中时压暗多少
}
