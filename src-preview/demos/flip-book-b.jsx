import FlipBookB from '../../library/ui/flip-book-b/FlipBookB.jsx'

// 和翻页书 A 用同一批 12 张样片(8 横 4 竖 → 10 个跨页),两件放在一起好比较。
//
// 地址里带 ?p= 可以把书钉在某个进度上不动,小数就是翻到一半:
//   /preview.html?p=3.5#/flip-book-b
// 这是验收用的把手 —— 「翻到一半长什么样」没法靠等动画播到一半去截,
// 后台标签页里动画帧是停的。参数写在 ? 后面而不是 # 后面,因为 # 整段被当成 slug。
export default function Demo() {
  const photos = Array.from({ length: 12 }, (_, i) => ({
    src: `/flip-book/photo-${String(i + 1).padStart(2, '0')}.jpg`,
    alt: `样片 ${i + 1}`,
  }))

  const raw = new URLSearchParams(window.location.search).get('p')
  const pinned = raw === null || raw === '' ? NaN : Number(raw)

  return (
    <div className="stage stage--bleed" style={{ background: '#2b3050', color: '#e6e8f2' }}>
      <FlipBookB images={photos} page={Number.isFinite(pinned) ? pinned : undefined} />
    </div>
  )
}
