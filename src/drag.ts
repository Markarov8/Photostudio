import type { PointerEvent as ReactPointerEvent } from 'react'

// Use pointer events so that dragging works on touch devices without relying
// on the browser's native drag image. The visible grip owns touch gestures.
export function beginMove(
  event: ReactPointerEvent<HTMLElement>,
  label: string,
  target: string,
  onDrop: (el: HTMLElement) => void,
) {
  if (!event.isPrimary || event.button !== 0) return
  const source = event.currentTarget,
    origin = event.target as HTMLElement
  if (origin.closest('a,select,input,textarea,.icon,.pop,.small')) return
  if (event.pointerType === 'touch' && !origin.closest('.grip')) return
  const x = event.clientX,
    y = event.clientY
  const ghost = document.createElement('div')
  ghost.className = 'dragLabel'
  ghost.textContent = label
  let over: HTMLElement | null = null,
    frame = 0,
    lastX = x,
    lastY = y
  function highlight() {
    const to = document.elementFromPoint(lastX, lastY)?.closest<HTMLElement>(target) || null
    if (over !== to) {
      over?.classList.remove('dragOver')
      to?.classList.add('dragOver')
      over = to
    }
  }
  function scroll() {
    const container = source.closest('aside')
    const dy = lastY < 65 ? -10 : lastY > innerHeight - 65 ? 10 : 0
    if (dy && !over?.closest('.mobileDrop')) {
      if (container) container.scrollBy(0, dy)
      else window.scrollBy(0, dy)
      highlight()
    }
    frame = requestAnimationFrame(scroll)
  }
  function move(e: PointerEvent) {
    if (event.pointerId !== e.pointerId) return
    if (!ghost.isConnected) {
      if (Math.hypot(e.clientX - x, e.clientY - y) < 6) return
      source.classList.add('dragging')
      document.body.append(ghost)
      document.body.classList.add('isMoving')
      frame = requestAnimationFrame(scroll)
    }
    lastX = e.clientX
    lastY = e.clientY
    ghost.style.transform =
      'translate(' +
      Math.max(4, Math.min(lastX + 14, innerWidth - ghost.offsetWidth - 5)) +
      'px,' +
      (lastY + 9) +
      'px)'
    highlight()
  }
  function cleanup() {
    cancelAnimationFrame(frame)
    over?.classList.remove('dragOver')
    source.classList.remove('dragging')
    document.body.classList.remove('isMoving')
    ghost.remove()
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', drop)
    window.removeEventListener('pointercancel', cleanup)
    window.removeEventListener('blur', cleanup)
    window.removeEventListener('keydown', escape)
  }
  function escape(e: KeyboardEvent) {
    if (e.key === 'Escape') cleanup()
  }
  function drop(e: PointerEvent) {
    if (e.pointerId !== event.pointerId) return
    const dragging = ghost.isConnected
    if (dragging) {
      lastX = e.clientX
      lastY = e.clientY
      highlight()
      const stop = (click: MouseEvent) => {
        click.preventDefault()
        click.stopPropagation()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      window.setTimeout(() => window.removeEventListener('click', stop, true), 50)
    }
    cleanup()
    if (dragging && over) onDrop(over)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', drop)
  window.addEventListener('pointercancel', cleanup)
  window.addEventListener('blur', cleanup)
  window.addEventListener('keydown', escape)
}
