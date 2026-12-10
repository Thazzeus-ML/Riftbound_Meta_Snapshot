"""Render mechanic value vs. cost-per-Might as an HTML/SVG chart (screenshot it to PNG with Playwright).

Usage: python scripts/mechanic_value_chart.py [mechanics_dir]
"""
import sys
from pathlib import Path
import pandas as pd, json, html
D=Path(sys.argv[1] if len(sys.argv)>1 else '/mnt/project-files/reports/mechanics/')
m=pd.read_csv(D/'mechanic_value_energy_power.csv')
m=m[(m.units_with_it>=5)&m.unit_cost_per_might.notna()&(m.family!='drawback')]
W,H=760,500; L,R,T,B=64,20,64,52
x0,x1=0.95,1.6; y0,y1=-1.2,1.6
sx=lambda v:L+(v-x0)/(x1-x0)*(W-L-R); sy=lambda v:T+(y1-v)/(y1-y0)*(H-T-B)
def grp(r):
    if r.contrast=='Too little to read' or pd.isna(r.impact_score): return 'n'
    return 'p' if r.impact_score>0.5 else ('m' if r.impact_score<-0.5 else 'n')
lab={'Bounce','Kill / destroy','Show Off','Stun','Card selection','Predict','Hidden','Unit tokens','Reaction','Board wipe','Static might boost','Ready / untap','Deflect','Direct damage','Enters ready','Empower','Temporary','Flow'}
pts=[];labels=[]
for _,r in m.iterrows():
    g=grp(r); cx,cy=sx(r.unit_cost_per_might),sy(r.total_value)
    tip=f"{r.mechanic}: value {r.total_value:+.2f} resources ({r.energy_value:+.2f} energy, {r.power_value:+.2f} power); units carrying it pay {r.unit_cost_per_might:.2f} per Might; impact {r.impact_score:+.1f}"
    pts.append(f'<circle class="pt {g}" cx="{cx:.1f}" cy="{cy:.1f}" r="5.5"><title>{html.escape(tip)}</title></circle>')
    if r.mechanic in lab:
        anchor='start'; dx=9
        if cx>W-160: anchor='end'; dx=-9
        oy={'Predict':12,'Ready / untap':-10,'Stun':-6,'Temporary':8}.get(r.mechanic,0)
        if r.mechanic in ('Deflect','Predict'): anchor='end'; dx=-9
        labels.append(f'<text class="lbl" x="{cx+dx:.1f}" y="{cy+4+oy:.1f}" text-anchor="{anchor}">{html.escape(r.mechanic)}</text>')
grid=[]
for v in [-1,-0.5,0,0.5,1,1.5]:
    grid.append(f'<line class="{"zero" if v==0 else "grid"}" x1="{L}" x2="{W-R}" y1="{sy(v):.1f}" y2="{sy(v):.1f}"/><text class="tick" x="{L-8}" y="{sy(v)+4:.1f}" text-anchor="end">{v:+.1f}</text>')
for v in [1.0,1.1,1.2,1.3,1.4,1.5,1.6]:
    grid.append(f'<text class="tick" x="{sx(v):.1f}" y="{H-B+18}" text-anchor="middle">{v:.1f}</text>')
grid.append(f'<line class="grid" x1="{sx(1.04):.1f}" x2="{sx(1.04):.1f}" y1="{T}" y2="{H-B}" stroke-dasharray="3 3"/><text class="tick" x="{sx(1.04)+4:.1f}" y="{T+12}">baseline 1.04 per Might</text>')
svg=f'''<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{{margin:0;background:#fff;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif}}
.title{{font-size:16px;font-weight:600;fill:#191919}} .sub{{font-size:12px;fill:#666}}
.tick{{font-size:11px;fill:#666}} .axis{{font-size:12px;fill:#444}} .lbl{{font-size:11px;fill:#191919}}
.grid{{stroke:#e6e6e6;stroke-width:1}} .zero{{stroke:#bdbdbd;stroke-width:1}}
.pt{{stroke:#fff;stroke-width:2}} .p{{fill:#257de0}} .m{{fill:#f47230}} .n{{fill:#a3a3a3}}
.leg{{font-size:12px;fill:#444}}
</style></head><body><svg width="{W}" height="{H}" viewBox="0 0 {W} {H}">
<text class="title" x="{L-50}" y="22">Mechanic value in resources vs. what its units pay per Might</text>
<text class="sub" x="{L-50}" y="40">Each dot is a mechanic carried by at least 5 units. Value = extra energy + power the cost model charges for it.</text>
<circle class="pt p" cx="{L-44}" cy="54" r="5"/><text class="leg" x="{L-35}" y="58">Wins more (impact &gt; +0.5)</text>
<circle class="pt m" cx="{L+150}" cy="54" r="5"/><text class="leg" x="{L+159}" y="58">Wins less (impact &lt; −0.5)</text>
<circle class="pt n" cx="{L+330}" cy="54" r="5"/><text class="leg" x="{L+339}" y="58">Neutral or unmeasured</text>
{''.join(grid)}{''.join(pts)}{''.join(labels)}
<text class="axis" x="{(L+W-R)/2}" y="{H-12}" text-anchor="middle">Energy + power paid per point of Might (units carrying the mechanic)</text>
<text class="axis" transform="translate(16,{(T+H-B)/2}) rotate(-90)" text-anchor="middle">Mechanic value (resources)</text>
</svg></body></html>'''
open(D/'mechanic_value_vs_cost_per_might.html','w').write(svg)
