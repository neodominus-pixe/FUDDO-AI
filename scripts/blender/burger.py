# Builds a cheeseburger in Blender from the reference photo's proportions and exports it to public/models/burger.glb.
#
#   blender --background --python scripts/blender/burger.py            (add BURGER_PREVIEW=<png> to also render a check)
#
# Metres, Z up (the glTF exporter turns that into Y up). From the photo: 0.125 wide, 0.114 tall; bottom bun, beef patty,
# a slice of cheese draped over it, ruffled lettuce, two tomato slices, two onion rings, a domed sesame bun on top.
import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

ROOT = r"C:\Users\User\Desktop\FUDDO_AI"
OUT = os.path.join(ROOT, "public", "models", "burger.glb")
PREVIEW = os.environ.get("BURGER_PREVIEW")
random.seed(11)
SEG = 96  # vertices round every disc

bpy.ops.wm.read_factory_settings(use_empty=True)


def lin(r, g, b):
    """sRGB 0-255 to the linear values a glTF material stores."""
    return tuple((c / 255) ** 2.2 for c in (r, g, b))


def material(name, rgb, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*lin(*rgb), 1)
    bsdf.inputs["Roughness"].default_value = rough
    return m


def add(name, bm, mat, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = smooth
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def lathe(profile, closed=False):
    """Revolve a list of (radius, height) points round the Z axis."""
    bm = bmesh.new()
    vs = [bm.verts.new((r, 0, z)) for r, z in profile]
    es = [bm.edges.new((vs[i], vs[i + 1])) for i in range(len(vs) - 1)]
    if closed:
        es.append(bm.edges.new((vs[-1], vs[0])))
    bmesh.ops.spin(bm, geom=vs + es, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau, steps=SEG)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def rounded_disc(r, h, edge, rings=10):
    """A flat disc with rounded rim, bottom on z=0: profile from the middle of the bottom to the middle of the top."""
    p = [(r * i / rings * (1 - edge / r), 0) for i in range(rings)]
    for a in range(0, 91, 15):  # bottom corner
        t = math.radians(a)
        p.append((r - edge + edge * math.sin(t), edge - edge * math.cos(t)))
    p.append((r, h - edge))
    for a in range(15, 91, 15):  # top corner
        t = math.radians(a)
        p.append((r - edge + edge * math.cos(t), h - edge + edge * math.sin(t)))
    for i in range(1, rings + 1):
        p.append(((r - edge) * (1 - i / rings), h))
    return p


def polar_sheet(radius, rings, z, ragged=0.0):
    """A disc-shaped surface whose height at every point comes from z(r, theta); `ragged` makes the rim uneven."""
    bm = bmesh.new()
    centre = bm.verts.new((0, 0, z(0, 0)))
    prev = [centre] * SEG
    for k in range(1, rings + 1):
        ring = []
        for i in range(SEG):
            th = math.tau * i / SEG
            r = radius * k / rings * (1 + ragged * noise.noise(Vector((math.cos(th) * 2, math.sin(th) * 2, 0.3))) * (k / rings))
            ring.append(bm.verts.new((r * math.cos(th), r * math.sin(th), z(r, th))))
        for i in range(SEG):
            j = (i + 1) % SEG
            if k == 1:
                bm.faces.new((centre, ring[i], ring[j]))
            else:
                bm.faces.new((prev[i], ring[i], ring[j], prev[j]))
        prev = ring
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def thicken(bm, t):
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=t)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def jitter(bm, side, top, scale=110.0, seed=0):
    """Rough up a surface of revolution: the rim in and out, the top up and down."""
    for v in bm.verts:
        n = noise.noise(Vector((v.co.x * scale + seed, v.co.y * scale, v.co.z * scale)))
        r = math.hypot(v.co.x, v.co.y)
        if r > 1e-6:
            d = side * n * min(1, r / 0.05)
            v.co.x += v.co.x / r * d
            v.co.y += v.co.y / r * d
        v.co.z += top * n


def move(ob, x=0, y=0, z=0, tilt=0.0):
    ob.location = (x, y, z)
    ob.rotation_euler = (math.radians(tilt), math.radians(tilt * 0.6), 0)


# --- materials -------------------------------------------------------------------------------------------------------
BUN_TOP = material("Bun top", (196, 128, 58), 0.55)
BUN_BOT = material("Bun bottom", (226, 168, 92), 0.6)
SESAME = material("Sesame", (238, 222, 186), 0.5)
BEEF = material("Beef", (92, 52, 32), 0.7)
CHEESE = material("Cheese", (250, 176, 20), 0.35)
LETTUCE = material("Lettuce", (116, 176, 50), 0.45)
TOMATO = material("Tomato", (212, 48, 28), 0.3)
ONION = material("Onion", (150, 64, 150), 0.4)

# --- bottom bun ------------------------------------------------------------------------------------------------------
add("Bun_Bottom", lathe(rounded_disc(0.0625, 0.025, 0.011)), BUN_BOT)

# --- beef patty ------------------------------------------------------------------------------------------------------
bm = lathe(rounded_disc(0.0595, 0.024, 0.008, rings=18))
jitter(bm, side=0.0016, top=0.0011, seed=3)
patty = add("Beef_Patty", bm, BEEF)
move(patty, z=0.020)

# --- cheese, draped over the patty and hanging down at the rim -------------------------------------------------------
def cheese_z(r, th):
    over = max(0.0, r - 0.051) / 0.0165
    return 0.0447 - 0.0125 * over**2 + 0.0008 * math.sin(th * 4) * over


add("Cheese", thicken(polar_sheet(0.0655, 22, cheese_z), -0.0016), CHEESE)

# --- lettuce: a ruffled disc with a frilly edge ----------------------------------------------------------------------
def lettuce_z(r, th):
    k = r / 0.07
    return 0.0488 + 0.0036 * k**1.4 * math.sin(th * 11 + r * 90) + 0.0024 * k**1.4 * math.sin(th * 17 - r * 60) + 0.007 * k**3


add("Lettuce", thicken(polar_sheet(0.0705, 26, lettuce_z, ragged=0.07), 0.0016), LETTUCE)

# --- tomato slices and onion rings -----------------------------------------------------------------------------------
t1 = add("Tomato_1", lathe(rounded_disc(0.0575, 0.0065, 0.003, rings=6)), TOMATO)
move(t1, z=0.0548, tilt=1.5)
t2 = add("Tomato_2", lathe(rounded_disc(0.0525, 0.0065, 0.003, rings=6)), TOMATO)
move(t2, x=0.007, y=-0.004, z=0.0588, tilt=-2.5)
for i, (rad, z, tilt) in enumerate(((0.0575, 0.0638, 2.0), (0.0515, 0.0658, -3.0))):
    ring = [(rad - 0.012, 0), (rad, 0), (rad, 0.0022), (rad - 0.012, 0.0022)]
    o = add(f"Onion_{i + 1}", lathe(ring, closed=True), ONION)
    move(o, z=z, tilt=tilt)

# --- domed bun with sesame seeds -------------------------------------------------------------------------------------
R, H, Z0 = 0.0625, 0.0395, 0.0668
dome = [(0, 0), (R - 0.004, 0), (R, 0.004)] + [(R * math.cos(math.radians(a)), 0.004 + H * math.sin(math.radians(a))) for a in range(6, 91, 6)]
top = add("Bun_Top", lathe(dome), BUN_TOP)
move(top, z=Z0)

seeds = bmesh.new()
for _ in range(150):
    a = math.radians(random.uniform(10, 86))
    th = random.uniform(0, math.tau)
    p = Vector((R * math.cos(a) * math.cos(th), R * math.cos(a) * math.sin(th), 0.004 + H * math.sin(a)))
    n = Vector((math.cos(a) * math.cos(th) / R, math.cos(a) * math.sin(th) / R, math.sin(a) / H)).normalized()
    m = Matrix.Translation(Vector((0, 0, Z0)) + p - n * 0.0004) @ n.to_track_quat("Z", "Y").to_matrix().to_4x4()
    m = m @ Matrix.Rotation(random.uniform(0, math.tau), 4, "Z") @ Matrix.Diagonal((0.0030, 0.0015, 0.0008, 1))
    bmesh.ops.create_uvsphere(seeds, u_segments=8, v_segments=6, radius=1.0, matrix=m)
add("Sesame_Seeds", seeds, SESAME)

# --- a check render --------------------------------------------------------------------------------------------------
if PREVIEW:
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.view_settings.view_transform = "Standard"
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
    sc.render.resolution_x = sc.render.resolution_y = 768
    sc.render.filepath = PREVIEW
    world = bpy.data.worlds.new("w")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.92, 0.91, 0.87, 1)
    bg.inputs["Strength"].default_value = 0.55
    floor = bpy.data.objects.new("floor", bpy.data.meshes.new("floor"))
    fm = bmesh.new()
    bmesh.ops.create_grid(fm, x_segments=1, y_segments=1, size=1.0)
    fm.to_mesh(floor.data)
    fm.free()
    floor.data.materials.append(material("floor", (236, 233, 224), 0.9))
    bpy.context.collection.objects.link(floor)
    light = bpy.data.objects.new("key", bpy.data.lights.new("key", "AREA"))
    light.data.energy, light.data.size = 7, 0.5
    light.location, light.rotation_euler = (-0.25, -0.4, 0.35), (math.radians(60), 0, math.radians(-30))
    bpy.context.collection.objects.link(light)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 90
    cam.location = (0, -0.62, 0.075)
    cam.rotation_euler = (math.radians(88), 0, 0)
    bpy.context.collection.objects.link(cam)
    sc.camera = cam
    bpy.ops.render.render(write_still=True)
    for o in (floor, light, cam):
        bpy.data.objects.remove(o)

# --- export ----------------------------------------------------------------------------------------------------------
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_apply=True)
print("burger written to", OUT, os.path.getsize(OUT), "bytes")
