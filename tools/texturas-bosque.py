"""Texturas de los mapas realistas (ui/public/tex) a partir de Poly Haven (CC0, https://polyhaven.com).

Descarga los originales de 1K en la carpeta que se indique y deja en el repo las versiones reducidas:
  python -I tools/texturas-bosque.py D:/ruta/para/originales
Requiere Pillow. Solo hace falta para rehacer las texturas; la app usa las ya generadas.
Hace únicamente las que falten: para rehacer una, bórrala antes de ui/public/tex.
"""
import json, math, os, random, sys, urllib.request
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

SRC = os.path.abspath(sys.argv[1])
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'ui', 'public', 'tex')
os.makedirs(SRC, exist_ok=True); os.makedirs(OUT, exist_ok=True)

def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; asset-fetch/1.0)'}), timeout=180).read()

def fetch(asset, *path):
    """Imagen `path` (p. ej. Diffuse/1k/jpg) de un recurso de Poly Haven; se guarda para no repetir la descarga."""
    meta = os.path.join(SRC, asset + '.json')
    if not os.path.exists(meta): open(meta, 'wb').write(get(f'https://api.polyhaven.com/files/{asset}'))
    node = json.load(open(meta))
    for k in path: node = node[k]
    f = os.path.join(SRC, node['url'].split('/')[-1])
    if not os.path.exists(f): open(f, 'wb').write(get(node['url']))
    return Image.open(f)

def save(im, name, q=80):
    im.save(os.path.join(OUT, name + '.webp'), quality=q, method=6, exact=True)
    print(name, im.size, os.path.getsize(os.path.join(OUT, name + '.webp')) // 1024, 'KB')

def missing(name): return not os.path.exists(os.path.join(OUT, name + '.webp'))

# ---------- Superficies que se repiten: color y relieve ----------
for name, asset in {'suelo': 'forrest_ground_01', 'hojarasca': 'forest_leaves_02', 'asfalto': 'asphalt_02', 'corteza': 'bark_brown_02',
                    'corteza-pino': 'pine_bark', 'teja': 'roof_09', 'revoque': 'beige_wall_001', 'tabla': 'weathered_brown_planks',
                    'piedra': 'old_stone_wall', 'tierra': 'grass_path_2',
                    'ladrillo': 'brick_wall_006', 'concreto': 'dirty_concrete', 'banqueta': 'large_square_pattern_01',
                    'arena': 'aerial_beach_01', 'pedregal': 'dry_ground_rocks', 'risco': 'cliff_side', 'roca': 'aerial_rocks_02',
                    'corteza-palma': 'palm_tree_bark', 'teja-curva': 'roof_3', 'sillar': 'mossy_sandstone'}.items():
    if missing(name): save(fetch(asset, 'Diffuse', '1k', 'jpg').convert('RGB'), name)
    if missing(name + '-n'): save(fetch(asset, 'nor_gl', '1k', 'jpg').convert('RGB'), name + '-n', 82)
for name, asset in {'cielo': 'wasteland_clouds_puresky', 'cielo-azul': 'kloofendal_48d_partly_cloudy_puresky', 'cielo-seco': 'qwantani_late_afternoon_puresky'}.items():
    if missing(name): save(fetch(asset, 'tonemapped').convert('RGB').resize((4096, 2048), Image.LANCZOS), name)

# ---------- Hojas dibujadas aquí: se pintan al doble y se reducen ----------
def leaf_card(w, h, draw, name):
    im = Image.new('RGBA', (w * 2, h * 2)); draw(ImageDraw.Draw(im), w * 2, h * 2)
    im = im.resize((w, h), Image.LANCZOS)
    a = im.getchannel('A'); mean = im.convert('RGB').resize((1, 1), Image.BOX, None).getpixel((0, 0)); k = 255 / max(1, a.resize((1, 1), Image.BOX).getpixel((0, 0)))
    bg = Image.new('RGB', im.size, tuple(min(255, int(c * k)) for c in mean)); bg.paste(im.convert('RGB'), mask=a.point(lambda v: 255 if v > 90 else 0)); bg.putalpha(a)   # sin borde negro al reducirse
    save(bg, name, 86)

def palma(d, w, h):
    # Fronda de palmera: raquis abajo al centro y folíolos largos que se cierran hacia la punta.
    r = random.Random(3); n = 74
    for pas in (0, 1):
        for i in range(n):
            t = i / (n - 1); y = h * (0.97 - 0.93 * t); L = w * 0.5 * (0.35 + 0.65 * math.sin(math.pi * min(1, 0.18 + 0.8 * t)) ** 0.8) * r.uniform(0.86, 1)
            ang = math.radians(74 - 48 * t ** 1.3 + r.uniform(-5, 5)); wd = w * 0.0125
            for sd in (-1, 1):
                if (i + (sd > 0)) % 2 != pas: continue
                tone = r.uniform(0.78, 1.12) * (0.72 if pas == 0 else 1); c = tuple(int(v * tone) for v in (74, 104, 34))
                x1, y1 = w / 2 + sd * L * math.sin(ang), y - L * math.cos(ang) * 0.72
                mx, my = w / 2 + sd * L * 0.5 * math.sin(ang), y - L * 0.5 * math.cos(ang) * 0.8 - h * 0.004
                nx, ny = math.cos(ang) * wd, math.sin(ang) * wd * sd
                d.polygon([(w / 2, y + wd), (mx + nx, my + ny), (x1, y1), (mx - nx, my - ny), (w / 2, y - wd)], fill=c + (255,))
                d.line([(w / 2, y), (mx, my), (x1, y1)], fill=tuple(min(255, int(v * 1.35)) for v in c) + (255,), width=2)
    d.polygon([(w / 2 - w * 0.016, h), (w / 2 + w * 0.016, h), (w / 2 + 2, h * 0.03), (w / 2 - 2, h * 0.03)], fill=(142, 138, 70, 255))

def platano(d, w, h):
    # Hoja grande con nervio central, venas y algún desgarro en el borde.
    r = random.Random(5); half = lambda t: w * 0.47 * math.sin(math.pi * min(1, 0.05 + 0.95 * t)) ** 0.55 if t < 1 else 0
    n = 120
    for sd in (-1, 1):
        cut = 0
        for i in range(n):
            t0, t1 = i / n, (i + 1.15) / n; y0, y1 = h * (0.96 - 0.94 * t0), h * (0.96 - 0.94 * t1)
            if r.random() < 0.075: cut = 1.0
            e = 1 - cut * r.uniform(0.25, 0.6); cut *= 0.25; g = r.uniform(0.9, 1.08) * (1.06 if i % 4 < 2 else 0.9); lift = h * 0.05
            d.polygon([(w / 2, y0), (w / 2 + sd * half(t0) * e, y0 - lift), (w / 2 + sd * half(t1) * e, y1 - lift), (w / 2, y1)], fill=(int(62 * g), int(108 * g), int(34 * g), 255))
    d.polygon([(w / 2 - w * 0.03, h), (w / 2 + w * 0.03, h), (w / 2 + 3, h * 0.02), (w / 2 - 3, h * 0.02)], fill=(150, 172, 86, 255))

def cactus(d, w, h):
    # Una costilla de cactus: el lomo al centro, con areolas y espinas.
    for x in range(w):
        k = 1 - abs(x / w - 0.5) * 2; d.line([(x, 0), (x, h)], fill=(int(48 + 52 * k), int(74 + 56 * k), int(38 + 30 * k), 255))
    r = random.Random(9)
    for i in range(8):
        cy = h * (i + 0.5) / 8
        for j in range(13):
            a = r.uniform(0, 2 * math.pi); L = w * r.uniform(0.16, 0.36); d.line([(w / 2, cy), (w / 2 + math.cos(a) * L, cy + math.sin(a) * L)], fill=(226, 214, 178, 255), width=3)
        d.ellipse([w / 2 - w * 0.05, cy - w * 0.05, w / 2 + w * 0.05, cy + w * 0.05], fill=(188, 172, 128, 255))

for name, w, h, f in (('palma', 512, 1024, palma), ('platano', 256, 512, platano), ('cactus', 128, 512, cactus)):
    if missing(name): leaf_card(w, h, f, name)

if not any(missing(n) for n in ('agujas', 'hojas', 'jacaranda', 'helecho')): sys.exit()   # lo que sigue tarda y sale todo junto

# ---------- Follaje con transparencia ----------
rnd = random.Random(7)

def cutout(asset, diff, alpha, box=None):
    d = fetch(asset, diff, '1k', 'jpg').convert('RGB'); a = fetch(asset, alpha, '1k', 'jpg').convert('L').resize(d.size)
    d.putalpha(a)
    return d.crop(box) if box else d

def paste(card, im, x, y, ang, scale, light=1.0):
    """Pega una hoja con el tallo (abajo, al centro) en (x, y)."""
    w, h = max(2, int(im.width * scale)), max(2, int(im.height * scale))
    s = im.resize((w, h), Image.LANCZOS)
    rgb = ImageEnhance.Brightness(s.convert('RGB')).enhance(light); rgb.putalpha(s.getchannel('A')); s = rgb
    big = Image.new('RGBA', (h * 2, h * 2)); big.paste(s, (h - w // 2, 0))   # el tallo queda en el centro del giro
    big = big.rotate(ang, Image.BICUBIC)
    card.paste(Image.alpha_composite(card.crop((int(x) - h, int(y) - h, int(x) + h, int(y) + h)), big), (int(x) - h, int(y) - h))

def bleed(im):
    """Rellena lo transparente con el color de las hojas vecinas: sin borde negro al reducirse a lo lejos."""
    a = im.getchannel('A'); out = im.convert('RGB'); known = a.point(lambda v: 255 if v > 40 else 0)
    base = Image.new('RGB', im.size, tuple(int(c) for c in out.resize((1, 1), Image.BOX, None).getpixel((0, 0))))
    acc = Image.composite(out, Image.new('RGB', im.size), known)
    for r in (64, 24, 8, 3):
        blur, cov = acc.filter(ImageFilter.GaussianBlur(r)), known.filter(ImageFilter.GaussianBlur(r))
        px, pc, pb = blur.load(), cov.load(), base.load()
        for y in range(im.height):
            for x in range(im.width):
                c = pc[x, y]
                if c > 6: pb[x, y] = tuple(min(255, v * 255 // c) for v in px[x, y])
    out = Image.composite(out, base, known); out.putalpha(a)
    return out

# Rama de abeto: ramitas a los dos lados de un eje, más cortas hacia la punta.
twigs = [cutout('fir_tree_01', 'twig_diff', 'twig_alpha', b) for b in ((307, 404, 660, 796), (670, 36, 985, 380))]
card = Image.new('RGBA', (1024, 1024))
ImageDraw.Draw(card).polygon([(505, 866), (519, 866), (514, 400), (510, 400)], fill=(74, 56, 38, 255))
for i in range(9):
    t = i / 8; y = 800 - t * 470
    for sd in (-1, 1):
        paste(card, twigs[(i + (sd > 0)) % 2], 512 - sd * 26, y + rnd.uniform(-12, 12), -sd * (62 - 26 * t + rnd.uniform(-8, 8)), 0.74 - 0.3 * t, 0.72 + 0.4 * t)
paste(card, twigs[0], 512, 420, 0, 0.72, 1.12)
save(bleed(card.crop((192, 100, 832, 868)).resize((512, 512), Image.LANCZOS)), 'agujas', 86)

# Racimo de hojas anchas: las del fondo más oscuras, para que la copa tenga profundidad.
b = [(15, 15, 125, 415), (165, 15, 350, 415), (365, 25, 475, 380), (525, 40, 660, 380), (705, 15, 845, 430), (15, 640, 185, 1020), (215, 590, 345, 1010), (420, 610, 575, 1020)]
sheet = cutout('island_tree_02', 'leaves_diff', 'leaves_alpha')
leaves = [sheet.crop(x) for x in b]
card = Image.new('RGBA', (1400, 1400))
N = 210
for i in range(N):
    t = i / N; r = 400 * rnd.random() ** 0.7 * (1.0 - 0.2 * t) - 70; th = rnd.uniform(0, 2 * math.pi)
    out = math.degrees(th) - 90 + rnd.uniform(-55, 55)      # la punta mira hacia fuera
    paste(card, rnd.choice(leaves), 700 + r * math.cos(th), 700 - r * math.sin(th), out, rnd.uniform(0.24, 0.36), 0.5 + 0.62 * t + rnd.uniform(-0.06, 0.06))
hojas = bleed(card.crop((188, 188, 1212, 1212)).resize((512, 512), Image.LANCZOS))
save(hojas, 'hojas', 86)
# Jacaranda en flor: el mismo racimo, en lila.
lila = ImageOps.colorize(ImageOps.autocontrast(hojas.convert('L')), (58, 34, 92), (232, 214, 250), (150, 112, 205)); lila.putalpha(hojas.getchannel('A'))
save(lila, 'jacaranda', 86)

# Fronda de helecho, con el tallo abajo.
f = cutout('jacaranda_tree', 'leaves_diff', 'leaves_alpha', (166, 20, 1012, 490))
f.paste((0, 0, 0, 0), (0, 314, 256, 470))   # punta de la fronda vecina
f = f.rotate(90, expand=True)
save(bleed(f.resize((256, 512), Image.LANCZOS)), 'helecho', 86)
