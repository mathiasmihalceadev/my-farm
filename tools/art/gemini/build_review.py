"""Build a review page of the v0.3 asset pass from the importers' manifests.

Run from this folder:  python3 build_review.py [out_dir]
Writes out_dir/index.html and copies every listed PNG under out_dir/assets/.
Every sprite is shown at 3x on a grass tile next to the farmer for scale; sheets with frames or rows
play their animations; night-light files are shown on a dark background over their sprite.
"""
import json, os, shutil, sys, glob, html

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(HERE, "..", "..", "..", "public", "assets"))
OUT = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/review"
SCALE = 3
TITLES = {
    "nature": "Natura Codrului, cules, construcții noi",
    "characters": "NPC-uri și portrete",
    "animals": "Animale sălbatice",
    "places": "Locuri speciale și peștera",
    "items": "Iconițe, pești, gătit, albine, interfață",
}


def copy(rel):
    src = os.path.join(ASSETS, rel)
    if not os.path.exists(src):
        return False
    dst = os.path.join(OUT, "assets", rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)
    return True


def png_size(path):
    with open(path, "rb") as f:
        head = f.read(24)
    return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    copy("sprites/farmer.png")
    sections = []
    total = 0
    for mf in sorted(glob.glob(os.path.join(HERE, "manifests", "v03_*.json"))):
        group = os.path.basename(mf)[4:-5]
        entries = json.load(open(mf))
        cards = []
        lights = {e["file"] for e in entries if e.get("kind") == "light" or e["file"].endswith(".light.png")}
        for e in entries:
            rel = e["file"]
            if rel in lights:
                continue
            if not copy(rel):
                cards.append(f'<div class="card missing"><b>{html.escape(rel)}</b><br>lipsește</div>')
                continue
            total += 1
            w, h = png_size(os.path.join(ASSETS, rel))
            meta = {"src": "assets/" + rel, "w": w, "h": h}
            sib = os.path.join(ASSETS, rel[:-4] + ".json")
            if os.path.exists(sib) and rel.startswith(("sprites/npc/", "sprites/wild/", "sprites/animals/")):
                j = json.load(open(sib))
                meta["frame"] = j["frame"]
                meta["rows"] = j["rows"]
            elif e.get("frames", 1) and e.get("frames", 1) > 1:
                fw = w // e["frames"]
                meta["frame"] = [fw, h]
                meta["rows"] = ["frames"]
            light = rel[:-4] + ".light.png"
            if light in lights and copy(light):
                meta["light"] = "assets/" + light
            name = os.path.basename(rel)[:-4]
            note = html.escape(e.get("notes", "") or "")
            cards.append(
                f'<div class="card" data-meta=\'{html.escape(json.dumps(meta))}\'>'
                f'<div class="stage"></div><div class="name">{html.escape(name)}</div>'
                f'<div class="dim">{w}×{h}{" · " + str(e.get("frames")) + " cadre" if e.get("frames", 1) and e.get("frames", 1) > 1 else ""}</div>'
                + "</div>")
        sections.append(f'<section><h2>{html.escape(TITLES.get(group, group))}</h2><div class="grid">'
                        f'<div class="card ref"><div class="stage" data-farmer="1"></div><div class="name">fermierul (scară)</div><div class="dim">16×32</div></div>'
                        + "".join(cards) + "</div></section>")
    page = f"""<!DOCTYPE html>
<html lang="ro"><head><meta charset="utf-8"><title>My Farm – asset-uri v0.3</title>
<meta name="claude:search" content="A review board of the pixel-art sprites made for version 0.3 of a farming game. Every tree, plant, building, character, animal, icon and interface piece is shown enlarged on grass next to the farmer for scale, with animations playing and night lights shown on a dark background. A list at the top names the drawings worth redoing.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{{margin:0;background:#2b2a24;color:#efe6cf;font:15px/1.4 system-ui,sans-serif}}
header{{padding:24px 28px 8px}} h1{{margin:0 0 4px;font-size:24px}} header p{{margin:0;color:#c9bd9c;max-width:70ch}}
section{{padding:8px 28px 24px}} h2{{font-size:18px;border-bottom:1px solid #4a4638;padding-bottom:6px}}
.grid{{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end}}
.card{{background:#3a382e;border-radius:6px;padding:8px;display:flex;flex-direction:column;align-items:center;gap:3px;max-width:420px}}
.card.ref{{outline:1px dashed #8a7f5c}} .card.missing{{color:#e07a5f}}
.stage{{background:#5e8a3c url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="%235e8a3c"/><rect width="47" height="47" fill="none" stroke="%2367954a" stroke-width="1"/></svg>');background-size:{16*SCALE}px {16*SCALE}px;display:flex;gap:6px;align-items:flex-end;padding:6px;flex-wrap:wrap}}
canvas{{image-rendering:pixelated;display:block}}
.name{{font-weight:600}} .dim{{color:#b5aa88;font-size:12px}} .note{{color:#d6c68f;font-size:12px;max-width:380px;text-align:center}}
.row{{display:flex;flex-direction:column;align-items:center;font-size:11px;color:#e9f1d8}}
.night{{background:#141634}} header h3{{margin:18px 0 6px;font-size:16px}} .todo{{margin:0;padding-left:20px;color:#d9cfb2;max-width:90ch}} .todo li{{margin:3px 0}}
</style></head><body>
<header><h1>Asset-uri v0.3 – verificare</h1>
<p>{total} sprite-uri și planșe din cele 21 de planșe Gemini, curățate și aduse la grila jocului. Totul e mărit de {SCALE} ori, pe iarbă, lângă fermier. Animațiile se mișcă singure; ce strălucește noaptea apare și pe fundal închis.</p>
<h3>Ar merita refăcute (nimic nu blochează jocul)</h3>
<ul class="todo">
<li><b>Bătrâna cu ierburi (9b):</b> fusta își schimbă culoarea între cadre (maro / bleumarin), iar coșul sare din spate în față la mersul spre dreapta.</li>
<li><b>Pescarul (9c):</b> găleata trece dintr-o mână în alta la mersul în sus.</li>
<li><b>Moara (3):</b> cele trei desene aveau roata identică; am rotit-o eu din cod. O roată desenată în poziții diferite ar arăta mai bine.</li>
<li><b>Planul de zbor al vulturului (4c):</b> cele două cadre văzute de sus sunt aproape la fel, deci abia se mișcă.</li>
<li><b>Trei mâncăruri din planșa 10 veche:</b> peștele în saramură, alunele prăjite și plăcinta cu zmeură au păstrat o nuanță rozalie de la strălucire.</li>
<li><b>Mai slabe la 16 px:</b> dulceața de afine (pare gri), inelul (piatra albastră dispare), minereul de cupru (pepitele sunt șterse), sapa de cupru și de fier (seamănă cu toporul), stupul plin (diferă puțin de cel gol).</li>
<li><b>Poarta de piatră văzută din lateral:</b> planșa n-o avea; am compus-o eu.</li>
<li><b>Urzica înaltă:</b> e desenată la fel de lată cât de înaltă, deci iese aproape cât urzica mică.</li>
</ul></header>
{''.join(sections)}
<script>
const S={SCALE};
const img=(src)=>new Promise(r=>{{const i=new Image();i.onload=()=>r(i);i.onerror=()=>r(null);i.src=src;}});
const anims=[];
function canvasFor(w,h){{const c=document.createElement('canvas');c.width=w;c.height=h;c.style.width=(w*S)+'px';c.style.height=(h*S)+'px';return c;}}
async function build(card){{
  const st=card.querySelector('.stage');
  if(st.dataset.farmer){{const f=await img('assets/sprites/farmer.png');const c=canvasFor(32,32);c.getContext('2d').drawImage(f,0,0,32,32,0,0,32,32);st.appendChild(c);return;}}
  const m=JSON.parse(card.dataset.meta);const i=await img(m.src);if(!i)return;
  const L=m.light?await img(m.light):null;
  if(m.frame){{
    const [fw,fh]=m.frame;const cols=Math.max(1,Math.floor(i.width/fw));
    m.rows.forEach((row,r)=>{{
      const box=document.createElement('div');box.className='row';
      const c=canvasFor(fw,fh);box.appendChild(c);const t=document.createElement('span');t.textContent=row;box.appendChild(t);st.appendChild(box);
      anims.push({{c,i,fw,fh,r,cols,L}});
      if(L){{const b2=document.createElement('div');b2.className='row night';const c2=canvasFor(fw,fh);b2.appendChild(c2);const t2=document.createElement('span');t2.textContent='noaptea';b2.appendChild(t2);st.appendChild(b2);anims.push({{c:c2,i,fw,fh,r,cols,L,night:true}});}}
    }});
  }} else {{
    const c=canvasFor(i.width,i.height);c.getContext('2d').drawImage(i,0,0);st.appendChild(c);
    if(L){{const b=document.createElement('div');b.className='night';const c2=canvasFor(i.width,i.height);const g=c2.getContext('2d');g.globalAlpha=.35;g.drawImage(i,0,0);g.globalAlpha=1;g.drawImage(L,0,0);b.appendChild(c2);st.appendChild(b);}}
  }}
}}
let tick=0;
function step(){{
  tick++;
  for(const a of anims){{const g=a.c.getContext('2d');g.clearRect(0,0,a.fw,a.fh);const k=tick%a.cols;
    if(a.night){{g.globalAlpha=.35;g.drawImage(a.i,k*a.fw,a.r*a.fh,a.fw,a.fh,0,0,a.fw,a.fh);g.globalAlpha=1;g.drawImage(a.L,k*a.fw,a.r*a.fh,a.fw,a.fh,0,0,a.fw,a.fh);}}
    else g.drawImage(a.i,k*a.fw,a.r*a.fh,a.fw,a.fh,0,0,a.fw,a.fh);}}
}}
Promise.all([...document.querySelectorAll('.card')].map(build)).then(()=>{{step();setInterval(step,160);}});
</script></body></html>"""
    open(os.path.join(OUT, "index.html"), "w").write(page)
    print("review:", OUT, total, "items")


if __name__ == "__main__":
    main()
