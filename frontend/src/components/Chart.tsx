import * as echarts from 'echarts'
import { useEffect, useRef } from 'react'

type Handler = (p: echarts.ECElementEvent) => void

/** Minimal ECharts wrapper: resizes with its box, keeps the previous frame while refetching. */
export function Chart({ option, height = 320, onClick, dimmed = false }: { option: echarts.EChartsOption | Record<string, unknown>; height?: number | string; onClick?: Handler; dimmed?: boolean }) {
  const el = useRef<HTMLDivElement>(null)
  const inst = useRef<echarts.ECharts | null>(null)
  const clickRef = useRef<Handler | undefined>(onClick)
  clickRef.current = onClick

  useEffect(() => {
    if (!el.current) return
    const c = echarts.init(el.current, undefined, { renderer: 'canvas' })
    inst.current = c
    c.on('click', (p) => clickRef.current?.(p as echarts.ECElementEvent))
    const ro = new ResizeObserver(() => c.resize())
    ro.observe(el.current)
    return () => { ro.disconnect(); c.dispose(); inst.current = null }
  }, [])

  useEffect(() => {
    inst.current?.setOption({ animationDuration: 250, textStyle: { fontFamily: 'Inter, system-ui, -apple-system, Segoe UI, sans-serif' }, ...option } as echarts.EChartsOption, { notMerge: true })
  }, [option])

  return <div ref={el} style={{ height, opacity: dimmed ? 0.55 : 1, transition: 'opacity .15s' }} className="w-full" />
}
