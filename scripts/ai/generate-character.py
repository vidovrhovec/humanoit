#!/usr/bin/env python3
"""Generate one complete character asset: a bald body reference plus a separate
bald head portrait made from the same reference, each reconstructed with
TRELLIS.2 and composed into one figure GLB with the neck join hidden.

Steps
  1. SDXL txt2img: full-body nude, straight front view, one standing figure,
     completely bald head.
  2. Crop the head from that reference, rebuild it at 1024 px with SDXL
     img2img (keeping the identity and skin tone, adding crisp facial detail).
  3. TRELLIS.2 (trellis-cli) reconstructs the body (res 1024, 300k faces) and
     the head separately (res 1024, 220k faces, 4096 atlas, no baked normal
     map — its faceted bake shows on generated faces).
  4. Match skin tone: the head portrait and the head mesh's baseColor atlas are
     tinted (skin mask only) to the body reference / body mesh median skin tone,
     so the composed figure has one continuous complexion.
  5. Compose with services/glb-mesh.mjs: clip both necks, scale the head to the
     body's skull width, align the neck rims and flare the head's neck collar so
     it sheathes the body's neck cut.
  6. Write library thumbnails (head portrait + body reference) and meta.json.

Requires: python3 + Pillow, a running stable-diffusion.cpp server (SDXL), the
trellis-cli binary and its GGUF model directory, and node for the compose step.
"""
import argparse, base64, io, json, os, shutil, struct, subprocess, sys, time, urllib.request
from PIL import Image, ImageChops, ImageDraw, ImageFilter

# ---------------------------------------------------------------- prompts ----
QUALITY = ('raw photograph, natural skin with pores and subtle imperfections, '
           'soft even studio lighting, sharp focus, detailed, 85mm lens')
HEAD_SUBJECT = {
    'woman': ('a completely bald 28 year old woman, shaved head, hairless smooth scalp, '
              'no hair at all, natural eyebrows, neutral relaxed expression, lips closed'),
    'man': ('a completely bald 32 year old man, shaved head, hairless smooth scalp, '
            'no hair at all, clean shaved face, no beard, neutral relaxed expression, lips closed'),
    'child': ('a completely bald 6 year old child, shaved head, hairless smooth scalp, '
              'no hair at all, neutral relaxed expression, lips closed, child proportions'),
}
BODY_SUBJECT = {
    'woman': ('a completely bald 28 year old woman, shaved head, hairless smooth scalp, '
              'no hair, completely nude, no clothes at all, naked, bare breasts, bare legs, '
              'standing straight facing the camera, arms relaxed at sides, legs slightly apart, '
              'full body from head to bare feet, full length shot'),
    'man': ('a completely bald 32 year old man, shaved head, hairless smooth scalp, '
            'no hair, clean shaved face, no beard, completely nude, no clothes at all, naked, '
            'standing straight facing the camera, arms relaxed at sides, legs slightly apart, '
            'full body from head to bare feet, full length shot'),
    'child': ('a completely bald 6 year old child, shaved head, hairless smooth scalp, '
              'no hair, completely nude, no clothes at all, smooth featureless mannequin-like body, '
              'no genitalia detail, standing straight facing the camera, arms relaxed at sides, '
              'legs together, full body from head to bare feet, child proportions, full length shot'),
}
NEG_BODY = ('clothes, underwear, bra, panties, shirt, pants, shorts, socks, shoes, hair, hairstyle, '
            'bangs, long hair, bun, ponytail, beard, moustache, multiple people, multiple views, '
            'reference sheet, collage, side view, back view, cropped head, cropped feet, out of frame, '
            'sitting, kneeling, raised arms, hands on hips, text, watermark, logo, cartoon, anime, '
            '3d render, doll, plastic skin, low quality, blurry, deformed hands, extra limbs, '
            'lingerie, briefs, boxer shorts, trunks, thong, g-string, swimsuit, bikini, bodysuit, '
            'leotard, towel, dress, skirt, jeans, tights, stockings, half body, close-up portrait, '
            'cropped legs, cropped feet, turning, side profile, looking away')
CHILD_NEG = ('underwear, briefs, diaper, panties, swimsuit, trunks, shorts, clothes, '
             'genitalia detail, erection, adult proportions')
HEAD_NEG = ('hair, hairstyle, bangs, long hair, bun, ponytail, beard, moustache, glasses, earrings, '
            'hat, clothes, scarf, neckline, multiple views, side view, back view, cropped head, '
            'out of frame, text, watermark, cartoon, anime, 3d render, doll, plastic skin, blurry, low quality')
def body_negative(kind):
    return NEG_BODY + (', ' + CHILD_NEG if kind == 'child' else '')
def head_negative(kind):
    return HEAD_NEG + (', ' + CHILD_NEG if kind == 'child' else '')

def body_prompt(kind):
    return (f'full body front view photograph of {BODY_SUBJECT[kind]}, '
            f'plain light grey studio background, centered, entire figure visible, {QUALITY}')

def head_prompt(kind):
    return (f'close-up studio portrait of {HEAD_SUBJECT[kind]}, facing the camera straight on, '
            f'head and neck, plain light grey studio background, {QUALITY}')

# ------------------------------------------------------------------- SDXL ----
def sd_call(base, path, payload, timeout=900):
    req = urllib.request.Request(base.rstrip('/') + path, data=json.dumps(payload).encode(),
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        out = json.loads(response.read())
    return [Image.open(io.BytesIO(base64.b64decode(x))).convert('RGB') for x in out.get('images', [])]

def b64(data):
    return base64.b64encode(data).decode()

# --------------------------------------------------------- head detection ----
def subject_mask(im):
    """Skin-tone foreground mask: the reference has a neutral grey backdrop."""
    rgb = im.convert('RGB')
    r, g, b = rgb.split()
    warm = ImageChops.subtract(r, b).point(lambda v: 255 if v > 14 else 0)
    bright = r.point(lambda v: 255 if v > 45 else 0)
    mask = ImageChops.multiply(warm, bright)
    w, h = rgb.size
    corners = sorted(rgb.getpixel((x, y)) for x in (2, 5, w - 3, w - 6) for y in (2, 5, h - 3, h - 6))
    bg = tuple(corners[len(corners) // 2])
    return mask, bg

def row_extents(mask, y):
    data = mask.crop((0, y, mask.size[0], y + 1)).tobytes()
    xs = [i for i, v in enumerate(data) if v]
    return (xs[0], xs[-1]) if xs else None

def find_head(im):
    mask, bg = subject_mask(im)
    w, h = mask.size
    data = mask.tobytes()
    rows = [y for y in range(h) if data[y * w:(y + 1) * w].count(255) > 2]
    if not rows:
        raise ValueError('No figure found in the generated body reference.')
    top, bottom = rows[0], rows[-1]
    tall = bottom - top + 1
    ext = [row_extents(mask, y) for y in range(top, bottom + 1)]
    widths = [(e[1] - e[0] + 1) if e else 0 for e in ext]
    head_max = max(range(0, max(1, int(0.12 * tall))), key=lambda i: widths[i])
    min_w, neck = widths[head_max], head_max
    for i in range(head_max + max(2, int(0.03 * tall)), min(len(widths), int(0.24 * tall))):
        if widths[i] < min_w:
            min_w, neck = widths[i], i
        if widths[i] > min_w * 1.55 and i > neck + 2:
            break
    head_bottom = top + neck + max(2, int(0.012 * tall))
    crown = [e for e in (row_extents(mask, y) for y in range(top, top + max(4, int(0.06 * tall)))) if e]
    cx = sum((e[0] + e[1]) / 2 for e in crown) / len(crown)
    head_w = max(max(e[1] - e[0] + 1 for e in crown), max(widths[:max(1, int(0.10 * tall))]))
    side = max(head_w * 1.45, (head_bottom - top) * 0.92)
    box = (int(max(0, cx - side / 2)), int(max(0, top - 0.02 * tall)),
           int(min(w, cx + side / 2)), int(min(h, head_bottom + 0.01 * tall)))
    return box, bg, (top, bottom)

def head_canvas(im, box, bg, size=1024):
    x0, y0, x1, y1 = box
    crop = im.crop((x0, y0, x1, y1))
    side = max(crop.size)
    canvas = Image.new('RGB', (side, side), tuple(int(v) for v in bg))
    canvas.paste(crop, ((side - crop.width) // 2, (side - crop.height) // 2))
    return canvas.resize((size, size), Image.LANCZOS)

# ---------------------------------------------------------------- trellis ----
def run_trellis(trellis_dir, models, image, out_glb, faces, log_path, res=1024, seed=42):
    env = dict(os.environ, LD_LIBRARY_PATH=trellis_dir)
    cmd = [os.path.join(trellis_dir, 'trellis-cli'), image, out_glb, '--res', str(res),
           '--models', models, '--seed', str(seed), '--faces', str(faces), '--atlas', '4096']
    started = time.time()
    with open(log_path, 'w') as log:
        result = subprocess.run(cmd, env=env, stdout=log, stderr=subprocess.STDOUT)
    if result.returncode != 0:
        raise RuntimeError('trellis-cli failed, see ' + log_path)
    return time.time() - started

# ------------------------------------------------------- skin tone match ----
def skin_pixel(r, g, b):
    if r < 55 or g < 35 or b < 25: return False
    return r >= g - 6 and g >= b - 12 and r - b >= 12 and 0 <= r - g <= 62 and 0 <= g - b <= 42

def skin_median(cols):
    skin = [c for c in cols if skin_pixel(*c)]
    if len(skin) < 80: skin = list(cols)
    n = len(skin)
    return tuple(sorted(c[i] for c in skin)[n // 2] for i in range(3))

def skin_mask(im):
    w, h = im.size
    src = im.load()
    mask = Image.new('L', (w, h), 0)
    mp = mask.load()
    for y in range(h):
        for x in range(w):
            if skin_pixel(*src[x, y]): mp[x, y] = 255
    return mask.filter(ImageFilter.GaussianBlur(2.0))

def image_skin_median(im):
    small = im.convert('RGB').copy()
    small.thumbnail((400, 400))
    cols = list(small.get_flattened_data()) if hasattr(small, 'get_flattened_data') else list(small.getdata())
    return skin_median(cols)

def match_skin(src_img, target, strength=1.0, clamp=(0.4, 2.4)):
    src = src_img.convert('RGB')
    src_med = image_skin_median(src)
    gains = [max(clamp[0], min(clamp[1], target[i] / max(1, src_med[i]))) for i in range(3)]
    gains = [1.0 + (g - 1.0) * strength for g in gains]
    mask = skin_mask(src)
    channels = []
    for ch, gain in zip(src.split(), gains):
        lut = [max(0, min(255, round(v * gain))) for v in range(256)]
        channels.append(ch.point(lut))
    tinted = Image.merge('RGB', channels)
    out = Image.composite(tinted, src, mask)
    return out, gains, src_med

def glb_locate_basecolor(glb):
    doc = json.loads(glb[20:20 + struct.unpack_from('<I', glb, 12)[0]].rstrip(b' \x00'))
    binary = glb[20 + struct.unpack_from('<I', glb, 12)[0] + 8:]
    prim = doc['meshes'][0]['primitives'][0]
    pbr = doc['materials'][prim['material']]['pbrMetallicRoughness']
    texture = doc['textures'][pbr['baseColorTexture']['index']]
    source = texture.get('extensions', {}).get('EXT_texture_webp', {}).get('source', texture.get('source'))
    image = doc['images'][source]
    view = doc['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    return doc, binary, view, binary[start:start + view['byteLength']]

def glb_uv_skin_median(path, step=2):
    glb = open(path, 'rb').read()
    doc, binary, view, raw = glb_locate_basecolor(glb)
    atlas = Image.open(io.BytesIO(raw)).convert('RGB')
    width, height = atlas.size
    pixels = atlas.load()
    prim = doc['meshes'][0]['primitives'][0]
    def accessor(index):
        acc = doc['accessors'][index]
        bv = doc['bufferViews'][acc['bufferView']]
        comps = {'VEC2': 2, 'VEC3': 3, 'SCALAR': 1}[acc['type']]
        stride = bv.get('byteStride') or comps * 4
        start = bv.get('byteOffset', 0) + acc.get('byteOffset', 0)
        return [struct.unpack_from('<' + 'f' * comps, binary, start + i * stride) for i in range(acc['count'])]
    uvs = accessor(prim['attributes']['TEXCOORD_0'])
    positions = accessor(prim['attributes']['POSITION'])
    cols = []
    for i in range(0, min(len(uvs), len(positions)), step):
        u, v = uvs[i]
        cols.append(pixels[int((u % 1.0) * width) % width, int((v % 1.0) * height) % height])
    return skin_median(cols)

def glb_replace_basecolor(path, webp_bytes):
    glb = open(path, 'rb').read()
    doc, binary, target_view, raw = glb_locate_basecolor(glb)
    target_view['byteLength'] = len(webp_bytes)
    chunks = []
    offset = 0
    for i, view in enumerate(doc['bufferViews']):
        data = webp_bytes if view is target_view else binary[view.get('byteOffset', 0):view.get('byteOffset', 0) + view['byteLength']]
        offset = (offset + 3) & ~3
        chunks.append((offset, data))
        view['byteOffset'] = offset
        offset += len(data)
    total = (offset + 3) & ~3
    out = bytearray(total)
    for start, data in chunks: out[start:start + len(data)] = data
    doc['buffers'][0]['byteLength'] = total
    js = json.dumps(doc, separators=(',', ':')).encode('utf-8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    glb_out = bytearray()
    glb_out += struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + total)
    glb_out += struct.pack('<II', len(js), 0x4E4F534A) + js
    glb_out += struct.pack('<II', total, 0x004E4942) + out
    tmp = path + '.tone.glb'
    open(tmp, 'wb').write(glb_out)
    os.replace(tmp, path)

def tone_match_glb(head_glb, body_glb):
    _, _, _, raw = glb_locate_basecolor(open(head_glb, 'rb').read())
    atlas = Image.open(io.BytesIO(raw)).convert('RGB')
    target = glb_uv_skin_median(body_glb)
    matched, gains, source = match_skin(atlas, target)
    buf = io.BytesIO()
    matched.save(buf, 'WEBP', quality=92, method=4)
    glb_replace_basecolor(head_glb, buf.getvalue())
    return {'bodySkin': list(target), 'headSkin': list(source), 'gains': [round(g, 3) for g in gains]}

def tone_match_portrait(head_path, reference_path):
    head = Image.open(head_path).convert('RGB')
    ref = Image.open(reference_path).convert('RGB')
    target = image_skin_median(ref)
    matched, gains, source = match_skin(head, target)
    matched.save(head_path)
    return {'portraitSkin': list(target), 'portraitFrom': list(source), 'portraitGains': [round(g, 3) for g in gains]}

def compose(repo, body_glb, head_glb, out_glb):
    code = ('import("./services/glb-mesh.mjs").then(async m=>{const fs=await import("node:fs");'
            'const r=m.composeGlb(fs.readFileSync(process.argv[1]),fs.readFileSync(process.argv[2]));'
            'fs.writeFileSync(process.argv[3],r.buffer);console.log(JSON.stringify(r.info))})')
    result = subprocess.run(['node', '-e', code, body_glb, head_glb, out_glb], cwd=repo,
                            capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError('Compose failed: ' + result.stderr.strip())
    return json.loads(result.stdout)

def thumbnails(body_path, head_path, outdir, name):
    head = Image.open(head_path).convert('RGB').resize((320, 320), Image.LANCZOS)
    head.save(os.path.join(outdir, 'head-320.png'))
    head.save(os.path.join(outdir, 'head-320.webp'), 'WEBP', quality=88, method=4)
    body = Image.open(body_path).convert('RGB')
    mask, bg = subject_mask(body)
    w, h = mask.size
    x0, y0, x1, y1 = mask.getbbox() or (0, 0, w, h)
    side = max(x1 - x0, (y1 - y0)) * 1.06
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    square = body.transform((360, 360), Image.EXTENT,
                            (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2),
                            resample=Image.BICUBIC, fillcolor=tuple(int(v) for v in bg))
    square.save(os.path.join(outdir, 'body-360.png'))
    square.save(os.path.join(outdir, 'body-360.webp'), 'WEBP', quality=88, method=4)

# ------------------------------------------------------------------- main ----
def main():
    repo = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    home = os.path.expanduser('~/.local/share/humanoit-ai')
    ap = argparse.ArgumentParser()
    ap.add_argument('--kind', required=True, choices=['woman', 'man', 'child'])
    ap.add_argument('--name', default='')
    ap.add_argument('--id', default='')
    ap.add_argument('--seed', type=int, default=None)
    ap.add_argument('--out', default=os.environ.get('HUMANOIT_GENERATED_HOME', os.path.join(home, 'generated')))
    ap.add_argument('--sd-url', default='http://127.0.0.1:8080')
    ap.add_argument('--trellis', default=os.path.join(home, 'trellis'))
    ap.add_argument('--models', default=os.path.join(home, 'models', 'trellis'))
    ap.add_argument('--res', type=int, default=1024)
    ap.add_argument('--faces-body', type=int, default=300000)
    ap.add_argument('--faces-head', type=int, default=220000)
    ap.add_argument('--denoise', type=float, default=0.38)
    ap.add_argument('--steps', type=int, default=28)
    ap.add_argument('--cfg', type=float, default=6)
    ap.add_argument('--source', default='', help='Existing body reference image; skips txt2img')
    ap.add_argument('--head-source', default='', help='Existing head portrait; skips head img2img')
    args = ap.parse_args()
    name = args.name.strip() or args.kind.capitalize()
    gid = args.id.strip() or args.kind
    seed = args.seed if args.seed is not None else int(time.time()) % 900000 + 1000
    outdir = os.path.join(args.out, gid)
    os.makedirs(outdir, exist_ok=True)
    print('character', gid, name, 'seed', seed, flush=True)

    # 1. Body reference -----------------------------------------------------
    ref_path = os.path.join(outdir, 'reference.png')
    if args.source:
        source = os.path.abspath(args.source)
        if source != os.path.abspath(ref_path):
            shutil.copyfile(source, ref_path)
    else:
        images = sd_call(args.sd_url, '/sdapi/v1/txt2img', {
            'prompt': body_prompt(args.kind), 'negative_prompt': body_negative(args.kind),
            'width': 832, 'height': 1216, 'steps': args.steps, 'cfg_scale': args.cfg,
            'seed': seed, 'sampler_name': 'euler_a'})
        images[0].save(ref_path)
        print('body reference ready', flush=True)

    # 2. Head portrait from the same reference -----------------------------
    head_path = os.path.join(outdir, 'head.png')
    if args.head_source:
        source = os.path.abspath(args.head_source)
        if source != os.path.abspath(head_path):
            shutil.copyfile(source, head_path)
    else:
        ref = Image.open(ref_path).convert('RGB')
        box, bg, span = find_head(ref)
        canvas = head_canvas(ref, box, bg)
        crop_path = os.path.join(outdir, 'head-crop.png')
        canvas.save(crop_path)
        portrait = sd_call(args.sd_url, '/sdapi/v1/img2img', {
            'init_images': [b64(open(crop_path, 'rb').read())],
            'prompt': head_prompt(args.kind), 'negative_prompt': head_negative(args.kind),
            'width': 1024, 'height': 1024, 'steps': args.steps, 'cfg_scale': args.cfg,
            'denoising_strength': args.denoise, 'seed': seed, 'sampler_name': 'euler_a'})
        portrait[0].save(head_path)
        print('head portrait ready', flush=True)
    portrait_tone = tone_match_portrait(head_path, ref_path)
    print('head portrait tone matched', portrait_tone['portraitGains'], flush=True)

    # 3. Body mesh -----------------------------------------------------------
    body_glb = os.path.join(outdir, 'body.glb')
    head_glb = os.path.join(outdir, 'head.glb')
    figure_glb = os.path.join(outdir, 'figure.glb')
    if not os.path.exists(body_glb):
        dt = run_trellis(args.trellis, args.models, ref_path, body_glb, args.faces_body,
                         os.path.join(outdir, 'body.log'), args.res, 42)
        print('body mesh', round(dt, 1), 's', flush=True)
    # 4. Head mesh (bald close-up = far more face pixels than the body view) --
    if not os.path.exists(head_glb):
        dt = run_trellis(args.trellis, args.models, head_path, head_glb, args.faces_head,
                         os.path.join(outdir, 'head.log'), args.res, 42)
        print('head mesh', round(dt, 1), 's', flush=True)
    tone = {'portrait': portrait_tone}
    tone.update(tone_match_glb(head_glb, body_glb))
    print('head mesh tone matched', tone['gains'], flush=True)
    info = compose(repo, body_glb, head_glb, figure_glb)
    print('figure composed', os.path.getsize(figure_glb), 'bytes', flush=True)

    # 5. Library assets ------------------------------------------------------
    thumbnails(ref_path, head_path, outdir, name)
    for leftover in ('body.ply', 'head.ply', 'body_base.png', 'head_base.png'):
        try:
            os.remove(os.path.join(outdir, leftover))
        except OSError:
            pass
    meta = {
        'id': gid, 'kind': args.kind, 'name': name, 'created': time.time(),
        'source': 'stable-diffusion.cpp SDXL + trellis.cpp TRELLIS.2',
        'seed': seed, 'resolution': args.res,
        'prompts': {'body': body_prompt(args.kind), 'head': head_prompt(args.kind),
                    'negative': body_negative(args.kind), 'headNegative': head_negative(args.kind)},
        'files': {'figure': 'figure.glb', 'head': 'head.glb', 'body': 'body.glb',
                  'reference': 'reference.png', 'headPortrait': 'head.png',
                  'headThumb': 'head-320.webp', 'bodyThumb': 'body-360.webp'},
        'compose': info, 'colorMatch': tone,
    }
    with open(os.path.join(outdir, 'meta.json'), 'w') as f:
        json.dump(meta, f, indent=1)
    print('done', gid, flush=True)

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('failed:', error, file=sys.stderr, flush=True)
        sys.exit(1)
