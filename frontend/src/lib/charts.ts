import type * as echarts from 'echarts'
import { C, baseAxis, legendBase, tooltipBase } from './theme'

/** Horizontal error-bar (p5..p95) custom series for a category y-axis. */
export function errorBarSeries(name: string, data: [number, number, number][], color = C.ink): echarts.CustomSeriesOption {
  // data: [lo, hi, yIndex]
  return {
    type: 'custom', name, z: 5,
    renderItem: (_params, api) => {
      const lo = api.coord([api.value(0), api.value(2)])
      const hi = api.coord([api.value(1), api.value(2)])
      const h = 6
      const style = { stroke: color, lineWidth: 1.5 }
      return {
        type: 'group',
        children: [
          { type: 'line', shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style },
          { type: 'line', shape: { x1: lo[0], y1: lo[1] - h, x2: lo[0], y2: lo[1] + h }, style },
          { type: 'line', shape: { x1: hi[0], y1: hi[1] - h, x2: hi[0], y2: hi[1] + h }, style },
        ],
      }
    },
    encode: { x: [0, 1], y: 2 },
    data,
    tooltip: { show: false },
  }
}

export function groupedBars(categories: string[], series: { name: string; data: (number | null)[]; color: string }[], opts: { yName?: string; fmt?: (v: number) => string } = {}): echarts.EChartsOption {
  const fmt = opts.fmt ?? ((v: number) => v.toFixed(2))
  return {
    grid: { left: 48, right: 12, top: 28, bottom: 28 },
    legend: { ...legendBase, data: series.map((s) => s.name) },
    tooltip: {
      ...tooltipBase, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(255,255,255,0.04)' } },
      valueFormatter: (v) => (typeof v === 'number' ? fmt(v) : '–'),
    },
    xAxis: { type: 'category', data: categories, ...baseAxis, splitLine: { show: false } },
    yAxis: { type: 'value', name: opts.yName, ...baseAxis },
    series: series.map((s) => ({
      type: 'bar', name: s.name, data: s.data, barMaxWidth: 22, barGap: '15%',
      itemStyle: { color: s.color, borderRadius: [4, 4, 0, 0] },
      emphasis: { itemStyle: { color: s.color, opacity: 1, borderColor: '#fff', borderWidth: 1 } },
    })),
  }
}
