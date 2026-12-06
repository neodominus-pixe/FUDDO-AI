# Builds the studio's Neapolitan pizza in Blender and exports it to public/models.
#
# Run inside Blender (through the MCP or the Text Editor):
#   exec(compile(open(path).read(), path, 'exec'), {'__name__': 'pizza', 'PIZZA_VARIANTS': ['margherita']})
#
# The pizza is one closed surface described over a flat "unrolled" plane: distance along the surface from the centre,
# and the angle round it. That plane is also the UV layout, so every map (colour, relief, shine) and the geometry are
# computed from the same height field and cannot disagree. The crust is identical in every variant; only what lies on
# the deck changes:
#   plain        dough only, for pizzas whose sauce and cheese are not tomato and mozzarella
#   sauce        tomato sauce, no cheese (marinara)
#   cheese       melted mozzarella, no tomato (bianca)
#   margherita   tomato sauce under melted mozzarella
import math
import os

import bmesh
import bpy
import numpy as np

ROOT = r"C:\Users\User\Desktop\FUDDO_AI"
OUT = os.path.join(ROOT, "public", "models")

SIZE = 1536  # pixels a side of every map
S_MAX = 0.205  # metres of surface, centre outwards, that the UV plane covers
SEED = 7319
ANGLES = 400  # vertices round the pizza

VARIANTS = {
    "plain": (False, False),
    "sauce": (True, False),
    "cheese": (False, True),
    "margherita": (True, True),
}

PX = 2 * S_MAX / SIZE
_axis = (np.arange(SIZE) + 0.5) / SIZE * 2 - 1
X, Y = np.meshgrid(_axis, _axis)  # row 0 is v = 0, the bottom of a Blender image
RHO = np.hypot(X, Y)
S = RHO * S_MAX
TH = np.arctan2(Y, X)
_f = np.fft.fftfreq(SIZE, d=PX)
F = np.hypot(*np.meshgrid(_f, _f))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None] if np.ndim(t) == 2 else t
    return a * (1 - t) + np.asarray(b) * t


def band(rng, lo, hi, beta=1.0):
    """Noise whose features are between lo and hi metres across, mean 0 and standard deviation 1."""
    spectrum = np.fft.fft2(rng.standard_normal((SIZE, SIZE)))
    keep = smooth(0.7 / hi, 1 / hi, F) * (1 - smooth(1 / lo, 1.4 / lo, F))
    n = np.fft.ifft2(spectrum * keep / np.maximum(F, 1e-6) ** beta).real
    return (n - n.mean()) / n.std()


def blur(a, sigma):
    return np.fft.ifft2(np.fft.fft2(a) * np.exp(-2 * (np.pi * F * sigma) ** 2)).real


def harmonics(rng, lo, hi, decay=1.0):
    """A smooth wander round the circle, peaking at about +/-1."""
    ks = np.arange(lo, hi + 1)
    amp = rng.normal(size=len(ks)) / ks**decay
    phase = rng.uniform(0, 2 * math.pi, len(ks))
    probe = np.linspace(0, 2 * math.pi, 720)
    peak = np.abs(sum(a * np.sin(k * probe + p) for a, k, p in zip(amp, ks, phase))).max()
    return lambda t: sum(a * np.sin(k * t + p) for a, k, p in zip(amp, ks, phase)) / peak


# --- The outline, centre to rim and back under -------------------------------------------------------------------------
_ctrl = np.array([
    (0.000, 0.0050), (0.098, 0.0050), (0.1065, 0.0053), (0.1125, 0.0105), (0.1190, 0.0225), (0.1285, 0.0310),
    (0.1395, 0.0275), (0.1470, 0.0160), (0.1498, 0.0068), (0.1455, 0.0014), (0.1350, 0.0002), (0.1200, 0.0), (0.0, 0.0),
])
_p = _ctrl
for _ in range(4):  # Chaikin corner cutting: a soft, puffy outline from a few points
    q = 0.75 * _p[:-1] + 0.25 * _p[1:]
    r = 0.25 * _p[:-1] + 0.75 * _p[1:]
    _p = np.vstack([_p[0], np.column_stack([q, r]).reshape(-1, 2), _p[-1]])
_seg = np.hypot(*np.diff(_p, axis=0).T)
SP = np.concatenate([[0], np.cumsum(_seg)])
RP, ZP = _p[:, 0], _p[:, 1]
_dr, _dz = np.gradient(RP, SP), np.gradient(ZP, SP)
_n = np.hypot(_dr, _dz)
NR, NZ = -_dz / _n, _dr / _n  # the outward normal of the outline, walking outwards over the top
S_OUT = SP[np.argmax(RP)]  # where the top of the pizza turns under
S_END = SP[-1]
C0 = float(np.interp(0.1065, RP[: np.argmax(RP)], SP[: np.argmax(RP)]))  # where the crust begins

_shape = np.random.default_rng(SEED)
CRUST_START = harmonics(_shape, 2, 7)  # how far in or out the crust starts
CRUST_HEIGHT = harmonics(_shape, 2, 9)  # fat in some places, thin in others
OUTLINE = harmonics(_shape, 2, 8)  # hand-stretched, not a circle
start = lambda t: C0 + 0.0055 * CRUST_START(t)


def fields(has_sauce, has_cheese):
    """Height (metres), colour (sRGB) and shine for one variant, all on the unrolled plane."""
    r = lambda k: np.random.default_rng(SEED + k)  # one stream per layer, so variants share the same crust
    c = start(TH)
    d = S - c
    top = 1 - smooth(S_OUT, S_OUT + 0.012, S)
    crust = smooth(-0.004, 0.007, d) * top
    under = smooth(S_OUT + 0.004, S_OUT + 0.016, S)

    # Crust relief: slow puffs, then the air bubbles the oven blows up, then fine dough texture.
    puffs = band(r(1), 0.012, 0.06, 1.2)
    rng = r(2)
    blister = np.zeros((SIZE, SIZE))
    warp = band(r(19), 0.004, 0.016)
    tops = np.zeros((SIZE, SIZE))
    for _ in range(210):
        a = rng.uniform(0, 2 * math.pi)
        s = float(start(np.array(a))) + rng.uniform(0.005, S_OUT - C0 + 0.002)
        rad = 0.0018 + 0.0058 * rng.uniform() ** 2.2
        cx, cy = s / S_MAX * math.cos(a), s / S_MAX * math.sin(a)
        i, j = int((cx + 1) / 2 * SIZE), int((cy + 1) / 2 * SIZE)
        w = int(rad / PX) + 2
        i0, i1, j0, j1 = max(i - w, 0), min(i + w, SIZE), max(j - w, 0), min(j + w, SIZE)
        dist = np.hypot(X[j0:j1, i0:i1] - cx, Y[j0:j1, i0:i1] - cy) * S_MAX / rad * (1 + 0.3 * warp[j0:j1, i0:i1])
        dome = np.clip(1 - dist * dist, 0, 1) ** 1.6
        blister[j0:j1, i0:i1] = np.maximum(blister[j0:j1, i0:i1], dome * rad * 0.42)
        burn = rng.uniform() ** 2.5
        tops[j0:j1, i0:i1] = np.maximum(tops[j0:j1, i0:i1], dome**5 * burn)
    crust_h = crust * (0.0013 * puffs + blister)
    h = crust_h + (0.00011 * crust + 0.00005 * (1 - crust)) * band(r(3), 0.0008, 0.006, 0.8)
    h += 0.00025 * band(r(4), 0.02, 0.08) * (1 - crust) * (1 - under)

    # Toasting: pale at the foot of the crust, gold on the shoulders, dark leopard spots and charred bubbles on top.
    spots = band(r(5), 0.004, 0.018, 0.9) + 0.7 * band(r(18), 0.03, 0.09)
    high = smooth(-0.0006, 0.0016, crust_h) * smooth(0.0, 0.5, crust)
    leopard = (0.42 * smooth(0.7, 1.5, spots) + 0.58 * smooth(1.5, 2.2, spots)) * high
    toast = 0.38 + 0.09 * band(r(6), 0.008, 0.05) + 0.17 * smooth(-0.001, 0.0028, crust_h)
    toast = toast * crust + (0.13 + 0.05 * band(r(7), 0.01, 0.05)) * (1 - crust)
    toast += 0.60 * leopard * crust + 0.55 * tops * crust
    toast = toast * (1 - under) + (0.46 + 0.16 * band(r(8), 0.006, 0.03)) * under
    toast = np.clip(toast, 0, 1)
    stops = np.array([0.0, 0.3, 0.55, 0.78, 1.0])
    ramp = np.array([(0.93, 0.83, 0.64), (0.89, 0.69, 0.40), (0.72, 0.44, 0.19), (0.38, 0.20, 0.09), (0.11, 0.08, 0.06)])
    col = np.dstack([np.interp(toast, stops, ramp[:, k]) for k in range(3)])
    flour = smooth(0.5, 1.3, band(r(9), 0.001, 0.006, 0.4)) * crust * (1 - smooth(0.0, 0.5, toast - 0.32))
    col = mix(col, (0.94, 0.91, 0.85), flour * 0.4)
    rough = 0.76 + 0.12 * smooth(0.7, 1.0, toast)

    # Tomato: stops short of the crust with a ragged edge, darker where it cooked thin against the dough.
    margin = 0.0042 + 0.0015 * band(r(10), 0.012, 0.05) + 0.0009 * band(r(21), 0.003, 0.012)
    ds = (c - margin) - S
    sauce = smooth(0.0, 0.0028, ds) if has_sauce else np.zeros((SIZE, SIZE))
    h += sauce * (0.00035 + 0.00011 * band(r(11), 0.004, 0.016, 1.2))
    red = mix(np.ones((SIZE, SIZE, 3)) * (0.52, 0.07, 0.03), (0.63, 0.105, 0.04), smooth(-1.6, 1.6, band(r(12), 0.004, 0.02)))
    red = mix(red, (0.30, 0.04, 0.02), smooth(1.2, 2.2, band(r(20), 0.0015, 0.006, 0.6)) * 0.35)
    red = mix(red, (0.36, 0.06, 0.03), (1 - smooth(0.0, 0.010, ds)) * 0.55)
    col = mix(col, red, sauce)
    rough = rough * (1 - sauce) + 0.33 * sauce

    # Mozzarella: torn pieces that melted into pools and ran together.
    rng = r(13)
    pools = []
    while len(pools) < 8:
        a, s = rng.uniform(0, 2 * math.pi), 0.09 * math.sqrt(rng.uniform())
        p = (s * math.cos(a), s * math.sin(a))
        if all(math.hypot(p[0] - q[0], p[1] - q[1]) > 0.040 for q in pools):
            pools.append(p)
    keep = np.ones((SIZE, SIZE))
    px, py = X * S_MAX, Y * S_MAX
    for p in pools:
        for _ in range(5):
            a, o = rng.uniform(0, 2 * math.pi), rng.uniform(0, 0.019)
            lump = np.exp(-((np.hypot(px - p[0] - o * math.cos(a), py - p[1] - o * math.sin(a)) / rng.uniform(0.012, 0.023)) ** 2.0))
            keep *= 1 - 0.8 * lump
    f = 1 - keep
    f = f + 0.10 * band(r(14), 0.014, 0.06, 1.4) + 0.07 * band(r(22), 0.004, 0.014)
    if has_cheese:
        cheese = smooth(0.42, 0.72, f) * smooth(-0.002, 0.006, ds)
        dome = np.clip((f - 0.42) / 0.5, 0, 1) ** 0.7
        h += smooth(-0.002, 0.006, ds) * dome * (0.0017 + 0.00012 * band(r(15), 0.005, 0.018, 1.2))
        # The fat that runs out of melting cheese stains the sauce orange round each pool.
        halo = smooth(0.26, 0.44, f) * (1 - cheese) * sauce
        col = mix(col, (0.74, 0.25, 0.07), halo * 0.5)
        rough = rough * (1 - halo) + 0.2 * halo
        white = mix(np.ones((SIZE, SIZE, 3)) * (0.96, 0.91, 0.78), (0.93, 0.82, 0.58), smooth(-0.4, 1.4, band(r(16), 0.01, 0.04)) * 0.55)
        white = mix(white, (0.80, 0.56, 0.27), smooth(1.0, 2.0, band(r(17), 0.006, 0.02, 1.2)) * dome * 0.8)
        col = mix(col, white, cheese)
        rough = rough * (1 - cheese) + 0.25 * cheese

    cavity = np.clip((blur(h, 0.0012) - h) / 0.0006, 0, 1)
    ao = 1 - 0.55 * cavity
    detail = (h - blur(h, 0.0016)) * (1 - 0.75 * np.maximum(sauce, cheese if has_cheese else 0))
    gy, gx = np.gradient(detail, PX)
    n = np.dstack([-gx * 1.2, -gy * 1.2, np.ones((SIZE, SIZE))])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    orm = np.dstack([ao, np.clip(rough, 0.04, 1), np.zeros((SIZE, SIZE))])
    return blur(h, 0.0009), np.clip(col, 0, 1), n * 0.5 + 0.5, orm


def sample(field, u, v):
    x, y = np.clip(u * SIZE - 0.5, 0, SIZE - 1.001), np.clip(v * SIZE - 0.5, 0, SIZE - 1.001)
    i, j = x.astype(int), y.astype(int)
    fx, fy = x - i, y - j
    return (field[j, i] * (1 - fx) * (1 - fy) + field[j, i + 1] * fx * (1 - fy)
            + field[j + 1, i] * (1 - fx) * fy + field[j + 1, i + 1] * fx * fy)


def build_mesh(name, height):
    rows = np.unique(np.concatenate([
        np.linspace(0.004, 0.095, 26), np.linspace(0.095, S_OUT + 0.014, 92), np.linspace(S_OUT + 0.014, S_END - 0.003, 14),
    ]))
    angles = np.linspace(0, 2 * math.pi, ANGLES, endpoint=False)
    s, t = np.meshgrid(rows, angles, indexing="ij")
    rho = np.minimum(s, S_MAX * 0.985) / S_MAX
    u, v = (rho * np.cos(t) + 1) / 2, (rho * np.sin(t) + 1) / 2
    disp = sample(height, u, v) * (1 - smooth(S_OUT + 0.012, S_OUT + 0.02, s))
    se = s - (start(t) - C0) * smooth(0.05, 0.105, s)
    r0, z0 = np.interp(se, SP, RP), np.interp(se, SP, ZP)
    upper = smooth(0.10, 0.12, se) * (1 - smooth(S_OUT, S_OUT + 0.01, se))
    z0 = z0 + (z0 - 0.005) * 0.12 * CRUST_HEIGHT(t) * upper
    rad = r0 * (1 + 0.016 * OUTLINE(t) * smooth(0.08, 0.14, r0)) + np.interp(se, SP, NR) * disp
    z = z0 + np.interp(se, SP, NZ) * disp
    ring = np.dstack([rad * np.cos(t), rad * np.sin(t), z]).reshape(-1, 3)
    top = [0.0, 0.0, float(0.005 + sample(height, np.array([0.5]), np.array([0.5]))[0])]
    verts = np.vstack([top, ring, [0.0, 0.0, 0.0]])
    uvs = np.vstack([[0.5, 0.5], np.dstack([u, v]).reshape(-1, 2), [0.5 + 0.49, 0.5]])

    n_rows, n_a = len(rows), ANGLES
    at = lambda a, b: 1 + a * n_a + (b % n_a)
    faces = [(0, at(0, b), at(0, b + 1)) for b in range(n_a)]
    faces += [(at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b + 1)) for a in range(n_rows - 1) for b in range(n_a)]
    last = len(verts) - 1
    faces += [(at(n_rows - 1, b), last, at(n_rows - 1, b + 1)) for b in range(n_a)]

    verts[:, 0] -= (verts[:, 0].max() + verts[:, 0].min()) / 2
    verts[:, 1] -= (verts[:, 1].max() + verts[:, 1].min()) / 2
    verts[:, 2] -= verts[:, 2].min()

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts.tolist(), [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    uv = mesh.uv_layers.new(name="UVMap")
    loops = np.zeros(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loops)
    uv.uv.foreach_set("vector", uvs[loops].ravel())
    mesh.shade_smooth()
    return mesh, verts


def image(name, rgb, colour):
    old = bpy.data.images.get(name)
    if old:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    img.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    rgba = np.dstack([rgb, np.ones((SIZE, SIZE))]).astype(np.float32)
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def occlusion_group():
    g = bpy.data.node_groups.get("glTF Material Output")
    if not g:
        g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        g.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    return g


def material(name, col, nrm, orm):
    old = bpy.data.materials.get(name)
    if old:
        bpy.data.materials.remove(old)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = lambda img: (lambda n: (setattr(n, "image", img), n)[1])(nt.nodes.new("ShaderNodeTexImage"))
    nt.links.new(tex(col).outputs["Color"], bsdf.inputs["Base Color"])
    normal = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(tex(nrm).outputs["Color"], normal.inputs["Color"])
    nt.links.new(normal.outputs["Normal"], bsdf.inputs["Normal"])
    split = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex(orm).outputs["Color"], split.inputs["Color"])
    nt.links.new(split.outputs[1], bsdf.inputs["Roughness"])
    nt.links.new(split.outputs[2], bsdf.inputs["Metallic"])
    out = nt.nodes.new("ShaderNodeGroup")
    out.node_tree = occlusion_group()
    nt.links.new(split.outputs[0], out.inputs["Occlusion"])
    return mat


def collection(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def build(variant, export=True):
    has_sauce, has_cheese = VARIANTS[variant]
    label = variant.capitalize()
    height, col, nrm, orm = fields(has_sauce, has_cheese)
    old = bpy.data.objects.get(f"SM_Pizza_{label}")
    if old:
        bpy.data.objects.remove(old)
    mesh, verts = build_mesh(f"SM_Pizza_{label}", height)
    mat = material(f"MAT_Pizza_{label}", image(f"T_Pizza_{label}_BC", col, True), image(f"T_Pizza_{label}_N", nrm, False), image(f"T_Pizza_{label}_ORM", orm, False))
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(f"SM_Pizza_{label}", mesh)
    collection("COL_Export").objects.link(obj)

    r = np.hypot(verts[:, 0], verts[:, 1])
    rim = verts[(r > 0.122) & (r < 0.142), 2]
    deck = verts[r < 0.09, 2]
    report = {
        "variant": variant, "vertices": len(mesh.vertices), "triangles": sum(len(p.vertices) - 2 for p in mesh.polygons),
        "width_cm": round(float(np.ptp(verts[:, 0])) * 100, 2), "depth_cm": round(float(np.ptp(verts[:, 1])) * 100, 2),
        "height_cm": round(float(verts[:, 2].max()) * 100, 2), "crust_mean_top_cm": round(float(np.percentile(rim, 90)) * 100, 2),
        "deck_median_cm": round(float(np.median(deck)) * 100, 3), "deck_top_cm": round(float(np.percentile(deck, 98)) * 100, 3),
    }
    if export:
        os.makedirs(OUT, exist_ok=True)
        path = os.path.join(OUT, f"pizza-{variant}.glb")
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.export_scene.gltf(
            filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
            export_image_format="WEBP", export_image_quality=82, export_materials="EXPORT", export_normals=True,
            export_texcoords=True, export_tangents=False, export_cameras=False, export_lights=False, export_animations=False,
            export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
            export_draco_texcoord_quantization=14,
        )
        report["file_kb"] = round(os.path.getsize(path) / 1024)
    return report


for name in globals().get("PIZZA_VARIANTS", ["margherita"]):
    print(build(name, globals().get("PIZZA_EXPORT", True)))
