// 翻页书 B 的姿态函数单测。跑法:npm test(Node 自带 runner,不装依赖)。
//
// 放在仓库根的 tests/ 而不是 library/ 下 —— 目录站把 library/** 全部当组件源码展示,
// 测试文件混进去会被算进文件数和行数。
//
// 期望值全部用手算的字面量,配置也在这里写死,不读 DEFAULTS:
// 默认值是照着录屏调出来的,以后还会再调,调参数不该让测试红。

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { footprint, leafPose, leafTransform } from '../../library/ui/flip-book-b/lib/pose.js'

const CFG = {
  tilt: 20,
  stepX: 0.2,
  stepZ: 0.4,
  lagZ: 0.5,
  perspective: 8,
  stackSize: 4,
  dimStep: 0.05,
  dimMax: 0.22,
  turnDim: 0.2,
}

const near = (actual, expected, eps = 1e-6, label = '') =>
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label} 期望 ${expected},得到 ${actual}(容差 ${eps})`,
  )

const pose = (d) => leafPose(d, CFG)

describe('摊平的当前跨页', () => {
  it('右页:贴着书脊,外沿朝人抬起 tilt 度,露正面', () => {
    const p = pose(1)
    assert.equal(p.side, 'right')
    assert.equal(p.face, 'front')
    near(p.angle, 20)
    assert.equal(p.x, 0)
    assert.equal(p.z, 0)
  })

  it('左页:同一根书脊,转到 180 − tilt,露背面', () => {
    const p = pose(0)
    assert.equal(p.side, 'left')
    assert.equal(p.face, 'back')
    near(p.angle, 160)
    assert.equal(p.x, 0)
    assert.equal(p.z, 0)
  })
})

describe('正在翻的那一张', () => {
  it('只转不挪:钉在书脊上', () => {
    for (const d of [0.1, 0.4, 0.75, 0.99]) {
      const p = pose(d)
      assert.equal(p.side, 'turning')
      assert.equal(p.x, 0)
      assert.equal(p.z, 0)
    }
  })

  it('角度从右页的 tilt 线性走到左页的 180 − tilt', () => {
    near(pose(0.75).angle, 55) // 走了四分之一:20 + 140 × 0.25
    near(pose(0.25).angle, 125) // 走了四分之三:20 + 140 × 0.75
  })

  it('立起来之前看到正面,过了 90° 看到背面', () => {
    assert.equal(pose(0.75).face, 'front') // 55°
    assert.equal(pose(0.25).face, 'back') // 125°
  })
})

describe('后面排着的页', () => {
  it('右侧:平行于屏幕,每深一层往外挪 stepX、往后退 stepZ,第一层少退 lagZ', () => {
    const r1 = pose(2)
    near(r1.angle, 0)
    near(r1.x, 0.2)
    near(r1.z, -0.2) // −0.4 × (1 − 0.5)

    const r2 = pose(3)
    near(r2.x, 0.4)
    near(r2.z, -0.6) // −0.4 × (2 − 0.5)

    const r4 = pose(5)
    near(r4.x, 0.8)
    near(r4.z, -1.4) // −0.4 × (4 − 0.5)
  })

  it('左侧:往左挪,同样往后退,整张翻成 180°', () => {
    const r1 = pose(-1)
    assert.equal(r1.side, 'left')
    assert.equal(r1.face, 'back')
    near(r1.angle, 180)
    near(r1.x, -0.2)
    near(r1.z, -0.2)
  })

  it('翻到一半时,左右两页都还贴在书脊上 —— 中间不能裂开一道缝', () => {
    // 这一刻正在翻的那张立成 90°,从正面看只剩一条线,挡不住任何东西
    const right = pose(1.5)
    near(right.angle, 20)
    assert.equal(right.x, 0)
    assert.equal(right.z, 0)

    const left = pose(-0.5)
    near(left.angle, 160)
    assert.equal(left.x, 0)
    assert.equal(left.z, 0)
  })

  it('退到第一层是后半程的事:走到四分之三时,放平、外移、后退各完成一半', () => {
    const right = pose(1.75)
    near(right.angle, 10)
    near(right.x, 0.1)
    near(right.z, -0.1) // −0.4 × (0.5 − 0.5 × 0.5)

    const left = pose(-0.75)
    near(left.angle, 170)
    near(left.x, -0.1)
    near(left.z, -0.1)
  })
})

describe('页数很多时', () => {
  it('超过 stackSize 的那层挤进最后一格:4 + 1 − e⁻¹ = 4.632', () => {
    const p = pose(6) // 右侧深度 5,比 stackSize 多 1
    near(p.x, 0.926424)
    near(p.z, -1.652848) // −0.4 × (4.632121 − 0.5)
  })

  it('再深也不会越过第 stackSize + 1 格', () => {
    for (const d of [10, 40, 1000]) {
      const p = pose(d)
      // ≤ 不是 <:深到一千层时 e⁻⁹⁹⁵ 在浮点里就是 0,外移正好落在边界上,这不算越界
      assert.ok(p.x <= 0.2 * 5, `d=${d} 外移 ${p.x} 不应超过 1.0`)
      assert.ok(p.x > 0.2 * 4, `d=${d} 外移 ${p.x} 应大于 0.8`)
    }
  })

  it('越过最后一格那一刻速度不变(斜率连续),不然页会顿一下', () => {
    const h = 1e-4
    const before = (pose(5).x - pose(5 - h).x) / h
    const after = (pose(5 + h).x - pose(5).x) / h
    near(before, 0.2, 1e-3, '格内斜率')
    near(after, 0.2, 1e-3, '格外斜率')
  })

  it('比 stackSize 深 4 层以上的不画', () => {
    assert.equal(pose(9).hidden, false) // 右侧深度 8
    assert.equal(pose(9.5).hidden, true)
    assert.equal(pose(-8).hidden, false) // 左侧深度 8
    assert.equal(pose(-8.5).hidden, true)
    assert.equal(pose(0.5).hidden, false)
  })
})

describe('谁挡谁', () => {
  // 一本 8 张硬页的书翻到 3.4:第 4 张正在翻,5–7 在右,0–3 在左
  const book = Array.from({ length: 8 }, (_, i) => pose(i - 3.4).order)

  it('正在翻的那张压在所有页上面', () => {
    const top = Math.max(...book)
    assert.equal(book[4], top)
    assert.equal(book.filter((o) => o === top).length, 1)
  })

  it('右边那叠:序号越大越深,越靠下层', () => {
    assert.deepEqual(book.slice(5), [994, 984, 974])
  })

  it('左边那叠:序号越小越深,越靠下层', () => {
    assert.deepEqual(book.slice(0, 4), [966, 976, 986, 996])
  })

  it('整页停住时,当前两页并列最前', () => {
    assert.equal(pose(1).order, 1000)
    assert.equal(pose(0).order, 1000)
    assert.equal(pose(2).order, 990)
  })
})

describe('明暗', () => {
  it('越深越暗,到 dimMax 为止', () => {
    assert.equal(pose(1).dim, 0)
    near(pose(3).dim, 0.1) // 深度 2 × 0.05
    near(pose(5).dim, 0.2) // 深度 4 × 0.05
    near(pose(100).dim, 0.22) // 槽位 5 × 0.05 = 0.25,被 dimMax 压住
    near(pose(-2).dim, 0.1) // 左边同理
  })

  it('翻的那张中途最暗,两头和躺着的页接得上', () => {
    near(pose(0.5).dim, 0.2) // 正中:turnDim × sin 90°
    near(pose(0.75).dim, 0.141421) // 四分之一处:0.2 × sin 45°
    near(pose(1 - 1e-7).dim, 0, 1e-6)
    near(pose(1e-7).dim, 0, 1e-6)
  })

  it('前一页落下的影子:当前页没有,退到第一层时落满', () => {
    assert.equal(pose(1).cast, 0)
    assert.equal(pose(1.5).cast, 0) // 前半程翻的那张还没压过来
    near(pose(1.75).cast, 0.5)
    assert.equal(pose(3).cast, 1)
    assert.equal(pose(-2).cast, 1)
    assert.equal(pose(0.5).cast, 0)
  })

  it('书脊处的暗:只有贴着书脊的页有,退下去就淡掉', () => {
    assert.equal(pose(1).crease, 1)
    assert.equal(pose(1.5).crease, 1)
    near(pose(1.75).crease, 0.5)
    assert.equal(pose(3).crease, 0)
    assert.equal(pose(0.5).crease, 1)
    assert.equal(pose(0).crease, 1)
  })
})

describe('整体性质', () => {
  // 0.37 这个偏移是为了让扫描点避开 d = 0.5(那里两边都是 90°,面的归属是约定不是性质)
  const sweep = []
  for (let d = -12.37; d < 13; d += 0.25) sweep.push(d)

  it('左右镜像:d 和 1 − d 是同一个姿态的左右翻转', () => {
    for (const d of sweep) {
      const a = pose(d)
      const b = pose(1 - d)
      near(a.angle + b.angle, 180, 1e-9, `d=${d} 角度之和`)
      near(a.x + b.x, 0, 1e-9, `d=${d} 外移之和`)
      near(a.z, b.z, 1e-9, `d=${d} 后退`)
      assert.notEqual(a.face, b.face, `d=${d} 两边应该露不同的面`)
      assert.equal(a.order, b.order, `d=${d} 遮挡层级`)
      near(a.dim, b.dim, 1e-9, `d=${d} 压暗`)
      near(a.cast, b.cast, 1e-9, `d=${d} 落影`)
      near(a.crease, b.crease, 1e-9, `d=${d} 书脊暗`)
    }
    // 上面那几条在「全部返回 0」时也成立,钉一个非零的锚点
    near(pose(3).x, 0.4)
  })

  it('翻页段和躺着的两段在交接处不跳', () => {
    const eps = 1e-6
    for (const d of [0, 1, 2, -1, 5, -4]) {
      const a = pose(d - eps)
      const b = pose(d + eps)
      near(a.angle, b.angle, 1e-3, `d=${d} 角度`)
      near(a.x, b.x, 1e-4, `d=${d} 外移`)
      near(a.z, b.z, 1e-4, `d=${d} 后退`)
      near(a.dim, b.dim, 1e-4, `d=${d} 压暗`)
      near(a.cast, b.cast, 1e-4, `d=${d} 落影`)
      near(a.crease, b.crease, 1e-4, `d=${d} 书脊暗`)
    }
    near(pose(1 + eps).angle, 20, 1e-3) // 锚点:交接处的值就是 tilt,不是随便哪个相等的数
  })

  it('翻的过程中角度一路增大,不回头', () => {
    let last = pose(0.999).angle
    for (let d = 0.99; d > 0; d -= 0.01) {
      const a = pose(d).angle
      assert.ok(a > last, `d=${d.toFixed(2)} 角度 ${a} 应大于上一步 ${last}`)
      last = a
    }
  })
})

describe('预留多大地方', () => {
  // 测试自己再投影一遍,不借被测模块的任何东西:
  // 硬页外沿在页面坐标里是 (x + cos, z + sin),透视缩放是 P / (P − Z)
  const project = (p, cfg) => {
    const a = (p.angle * Math.PI) / 180
    const X = p.x + Math.cos(a)
    const Z = p.z + Math.sin(a)
    const scale = cfg.perspective / (cfg.perspective - Z)
    return { edge: Math.abs(X) * scale, scale }
  }

  it('叠页往外排得比往后缩得快时,最宽的是挤在最后一格的那些页', () => {
    // (1 + 0.2 × 5) × 8 / (8 + 0.4 × (5 − 0.5)) = 16 / 9.8
    near(footprint(CFG).halfWidth, 1.632653, 1e-4)
  })

  it('最高的是立到 90° 的那张:外沿离镜头近了一个页宽', () => {
    near(footprint(CFG).heightScale, 8 / 7, 1e-6)
  })

  // 镜头很近、叠页猛往后缩的一套参数:这时最宽的反而是抬着的当前页
  const STEEP = { ...CFG, tilt: 30, stepX: 0.05, stepZ: 1, perspective: 3 }

  it('叠页往后缩得更快时,最宽的是抬着的当前页', () => {
    // cos 30° × 3 / (3 − sin 30°) = 0.866025 × 1.2
    near(footprint(STEEP).halfWidth, 1.03923, 1e-3)
    near(footprint(STEEP).heightScale, 1.5, 1e-6)
  })

  it('镜头贴得很近时最宽的是翻到某个中间角度的那张,峰很尖,不能靠采样去碰', () => {
    // 外沿投影 cos a × P / (P − sin a) 在 sin a = 1/P 处最大,值为 P / √(P² − 1)。
    // P = 1.0001 → 1.0001 / √0.00020001 = 70.71598;按固定步长扫只能扫到 68.7
    near(footprint({ ...CFG, perspective: 1.0001 }).halfWidth, 70.71598, 1e-3)
  })

  it('任何进度下,任何一张硬页的投影都不超出预留的范围', () => {
    for (const cfg of [CFG, STEEP]) {
      const { halfWidth, heightScale } = footprint(cfg)
      for (let d = -60; d <= 60; d += 0.013) {
        const { edge, scale } = project(leafPose(d, cfg), cfg)
        assert.ok(edge <= halfWidth + 1e-3, `d=${d.toFixed(3)} 外沿 ${edge} 超出半宽 ${halfWidth}`)
        assert.ok(scale <= heightScale + 1e-3, `d=${d.toFixed(3)} 放大 ${scale} 超出 ${heightScale}`)
      }
    }
  })
})

describe('写成 CSS transform', () => {
  const css = (d) => leafTransform(pose(d), 300, CFG)

  it('顺序是 透视 → 平移 → 旋转:旋转最后写,才是绕书脊转完再挪走', () => {
    assert.equal(css(2), 'perspective(2400px) translate3d(60px, 0px, -60px) rotateY(0deg)')
  })

  it('角度取负:CSS 的 rotateY 正方向是右边往屏幕里去,翻页要朝人这边立起来', () => {
    assert.equal(css(0.75), 'perspective(2400px) translate3d(0px, 0px, 0px) rotateY(-55deg)')
  })

  it('左边那叠:往左挪,整张翻过去', () => {
    assert.equal(css(-1), 'perspective(2400px) translate3d(-60px, 0px, -60px) rotateY(-180deg)')
  })

  it('像素保留两位小数,够用且字符串稳定', () => {
    assert.equal(css(6), 'perspective(2400px) translate3d(277.93px, 0px, -495.85px) rotateY(0deg)')
  })
})
