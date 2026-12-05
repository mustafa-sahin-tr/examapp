"""Subject cover images for test cards, rendered with Blender (procedural clay-style scenes, no text).

Run:  blender -b --factory-startup -P tools/subject-covers/render.py -- <out dir> [key ...]
Writes <out dir>/<key>.png (1152x720). Convert + copy with tools/subject-covers/build.sh.
Each key is <subject>-<variant>; the card picks the variant from the test's topic (see subject-cover.ts).
"""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

W, H = 1152, 720

# Pastel background + accent palette per subject (accent = the subject color of the card, lighter shades for props).
PALETTES = {
    "matematik": dict(bg=(0.80, 0.87, 1.00), a=(0.11, 0.31, 0.85), b=(0.98, 0.75, 0.25), c=(0.96, 0.45, 0.45)),
    "fen": dict(bg=(0.80, 0.95, 0.88), a=(0.02, 0.47, 0.34), b=(0.30, 0.75, 0.95), c=(0.98, 0.72, 0.25)),
    "fizik": dict(bg=(1.00, 0.86, 0.85), a=(0.73, 0.11, 0.11), b=(0.35, 0.45, 0.95), c=(0.98, 0.80, 0.20)),
    "kimya": dict(bg=(0.82, 0.96, 0.90), a=(0.02, 0.47, 0.34), b=(0.95, 0.40, 0.60), c=(0.40, 0.60, 0.98)),
    "biyoloji": dict(bg=(1.00, 0.92, 0.80), a=(0.71, 0.33, 0.04), b=(0.30, 0.70, 0.35), c=(0.95, 0.45, 0.55)),
    "turkce": dict(bg=(0.90, 0.85, 1.00), a=(0.43, 0.16, 0.85), b=(0.98, 0.70, 0.30), c=(0.25, 0.70, 0.85)),
    "sosyal": dict(bg=(0.80, 0.95, 0.94), a=(0.06, 0.46, 0.43), b=(0.98, 0.65, 0.30), c=(0.95, 0.40, 0.40)),
    "tarih": dict(bg=(1.00, 0.86, 0.92), a=(0.75, 0.09, 0.36), b=(0.98, 0.80, 0.45), c=(0.55, 0.45, 0.85)),
    "ingilizce": dict(bg=(1.00, 0.89, 0.82), a=(0.76, 0.25, 0.05), b=(0.30, 0.55, 0.95), c=(0.98, 0.80, 0.30)),
    "din": dict(bg=(1.00, 0.93, 0.80), a=(0.71, 0.33, 0.04), b=(0.20, 0.55, 0.50), c=(0.98, 0.85, 0.45)),
    "genel": dict(bg=(0.87, 0.87, 1.00), a=(0.26, 0.22, 0.79), b=(0.98, 0.75, 0.25), c=(0.30, 0.75, 0.70)),
    "etkinlik": dict(bg=(0.85, 0.93, 1.00), a=(0.26, 0.22, 0.79), b=(0.98, 0.55, 0.35), c=(0.30, 0.75, 0.50)),
}

WHITE = (0.96, 0.96, 0.96)
P = {}  # current palette


# ---------------------------------------------------------------- helpers

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in _engines() else "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = W, H
    sc.render.image_settings.file_format = "PNG"
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    try:
        sc.eevee.taa_render_samples = 64
        sc.eevee.use_shadows = True
        sc.eevee.use_raytracing = True
    except AttributeError:
        pass
    world = bpy.data.worlds.new("w")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (*tint(P["bg"], 1.0), 1)
    bg.inputs[1].default_value = 0.35


def _engines():
    return {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}


def tint(c, f):
    return tuple(min(1.0, x * f) for x in c)


def lin(c):
    # sRGB → linear for material colors
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


_mats = {}


def mat(color, rough=0.55, glass=False, emit=0.0, alpha=1.0):
    key = (color, rough, glass, emit, alpha)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new("m")
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*lin(color), 1)
    bsdf.inputs["Roughness"].default_value = rough
    if glass:
        # Stylized glass: a light, mostly see-through shell (Eevee blended), so the liquid inside reads clearly.
        bsdf.inputs["Roughness"].default_value = 0.08
        bsdf.inputs["Alpha"].default_value = 0.28
        bsdf.inputs["Coat Weight"].default_value = 1.0
        try:
            m.surface_render_method = "BLENDED"
        except AttributeError:
            m.blend_method = "BLEND"
        m.use_backface_culling = False
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*lin(color), 1)
        bsdf.inputs["Emission Strength"].default_value = emit
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
    _mats[key] = m
    return m


def finish(obj, color, bevel=0.04, smooth=True, **kw):
    obj.data.materials.append(mat(color, **kw))
    if bevel:
        mod = obj.modifiers.new("b", "BEVEL")
        mod.width = bevel
        mod.segments = 4
        mod.limit_method = "ANGLE"
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj


def place(obj, loc=(0, 0, 0), rot=(0, 0, 0), scale=None):
    obj.location = loc
    obj.rotation_euler = tuple(math.radians(r) for r in rot)
    if scale is not None:
        obj.scale = scale if isinstance(scale, tuple) else (scale, scale, scale)
    return obj


def cube(color, loc, size=(1, 1, 1), rot=(0, 0, 0), bevel=0.06, **kw):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.object
    place(o, loc, rot, size)
    bpy.ops.object.transform_apply(scale=True)
    return finish(o, color, bevel=bevel, smooth=False, **kw)


def sphere(color, loc, r=0.5, **kw):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=48, ring_count=24, location=loc)
    return finish(bpy.context.object, color, bevel=0, **kw)


def cyl(color, loc, r=0.5, depth=1, rot=(0, 0, 0), verts=48, bevel=0.03, **kw):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts, location=loc)
    o = place(bpy.context.object, loc, rot)
    return finish(o, color, bevel=bevel, smooth=False, **kw)


def cone(color, loc, r1=0.5, r2=0.0, depth=1, rot=(0, 0, 0), verts=48, bevel=0.03, **kw):
    bpy.ops.mesh.primitive_cone_add(radius1=r1, radius2=r2, depth=depth, vertices=verts, location=loc)
    o = place(bpy.context.object, loc, rot)
    return finish(o, color, bevel=bevel, smooth=verts > 8, **kw)


def torus(color, loc, R=0.6, r=0.12, rot=(0, 0, 0), **kw):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=64, minor_segments=24, location=loc)
    o = place(bpy.context.object, loc, rot)
    return finish(o, color, bevel=0, **kw)


def lathe(color, profile, loc=(0, 0, 0), **kw):
    """Revolve a (radius, z) profile around Z (bottles, flasks, lamps)."""
    mesh = bpy.data.meshes.new("lathe")
    verts, faces, n = [], [], 48
    for i in range(n):
        a = 2 * math.pi * i / n
        for (r, z) in profile:
            verts.append((r * math.cos(a), r * math.sin(a), z))
    m = len(profile)
    for i in range(n):
        j = (i + 1) % n
        for k in range(m - 1):
            faces.append((i * m + k, j * m + k, j * m + k + 1, i * m + k + 1))
    mesh.from_pydata(verts, [], faces)
    o = bpy.data.objects.new("lathe", mesh)
    bpy.context.collection.objects.link(o)
    o.location = loc
    return finish(o, color, bevel=0, **kw)


def ground():
    """Curved studio backdrop (floor bending up into a wall) in the background color: no horizon line."""
    prof = [(-40.0, 0.0), (3.0, 0.0)]
    for i in range(1, 13):
        a = math.radians(90 * i / 12)
        prof.append((3.0 + 4.0 * math.sin(a), 4.0 - 4.0 * math.cos(a)))
    prof.append((7.0, 30.0))
    verts, faces = [], []
    for x in (-40.0, 40.0):
        for (y, z) in prof:
            verts.append((x, y, z))
    m = len(prof)
    for k in range(m - 1):
        faces.append((k, k + 1, m + k + 1, m + k))
    mesh = bpy.data.meshes.new("bd")
    mesh.from_pydata(verts, [], faces)
    g = bpy.data.objects.new("bd", mesh)
    bpy.context.collection.objects.link(g)
    for p in mesh.polygons:
        p.use_smooth = True
    g.data.materials.append(mat(P["bg"], rough=0.95))


def lights_camera(target=(0, 0, 0.6), dist=9.0, elev=22, azim=-35, lens=50):
    t = Vector(target)
    a, e = math.radians(azim), math.radians(elev)
    cam_loc = t + Vector((dist * math.cos(e) * math.sin(a), -dist * math.cos(e) * math.cos(a), dist * math.sin(e)))
    bpy.ops.object.camera_add(location=cam_loc)
    cam = bpy.context.object
    cam.data.lens = lens
    direction = t - cam_loc
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam

    def area(loc, energy, size, color=(1, 1, 1)):
        bpy.ops.object.light_add(type="AREA", location=loc)
        lt = bpy.context.object
        lt.data.energy = energy
        lt.data.size = size
        lt.data.color = color
        d = t - Vector(loc)
        lt.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

    area((-5, -6, 8), 700, 4, (1.0, 0.97, 0.92))  # key
    area((7, -3, 4), 220, 6, (0.92, 0.95, 1.0))  # fill
    area((0, 2, 9), 250, 8)  # top / rim
    area((3, 9, 5), 150, 10)  # backdrop wash


# ---------------------------------------------------------------- props

def book(loc, color, size=(1.6, 1.15, 0.28), rot=(0, 0, 0)):
    x, y, z = loc
    w, d, h = size
    cube(color, (x, y, z), (w, d, h), rot, bevel=0.05)
    # pages: inset light block on three sides
    cube((0.98, 0.96, 0.90), (x + 0.04 * math.cos(math.radians(rot[2])), y + 0.04 * math.sin(math.radians(rot[2])), z),
         (w - 0.1, d - 0.08, h * 0.72), rot, bevel=0.01)


def pencil(loc, rot, length=2.4, color=None):
    color = color or P["b"]
    o = cyl(color, loc, r=0.11, depth=length, rot=rot, verts=6, bevel=0.01)
    # tip
    rx, ry, rz = (math.radians(v) for v in rot)
    from mathutils import Euler
    axis = Euler((rx, ry, rz)).to_matrix() @ Vector((0, 0, 1))
    tip_loc = Vector(loc) + axis * (length / 2 + 0.15)
    cone((0.95, 0.85, 0.65), tuple(tip_loc), r1=0.11, depth=0.3, rot=rot, verts=6, bevel=0)
    cone((0.15, 0.15, 0.18), tuple(Vector(loc) + axis * (length / 2 + 0.27)), r1=0.035, depth=0.07, rot=rot, verts=6, bevel=0)
    cyl(P["c"], tuple(Vector(loc) - axis * (length / 2 + 0.08)), r=0.112, depth=0.16, rot=rot, verts=24)
    return o


def flask(loc, glass_tint, liquid, scale=1.0):
    x, y, z = loc
    s = scale
    prof = [(0.0, 0.0), (0.62 * s, 0.0), (0.66 * s, 0.06 * s), (0.62 * s, 0.25 * s), (0.18 * s, 1.05 * s),
            (0.17 * s, 1.55 * s), (0.22 * s, 1.62 * s), (0.20 * s, 1.66 * s)]
    lathe(glass_tint, prof, (x, y, z), glass=True)
    liq = [(0.0, 0.02 * s), (0.58 * s, 0.02 * s), (0.60 * s, 0.07 * s), (0.56 * s, 0.25 * s), (0.36 * s, 0.6 * s), (0.0, 0.6 * s)]
    lathe(liquid, liq, (x, y, z), rough=0.3)


def beaker(loc, liquid, scale=1.0):
    x, y, z = loc
    s = scale
    lathe((0.9, 0.95, 1.0), [(0.0, 0.0), (0.5 * s, 0.0), (0.52 * s, 0.05 * s), (0.52 * s, 1.2 * s), (0.58 * s, 1.26 * s)],
          (x, y, z), glass=True)
    lathe(liquid, [(0.0, 0.03 * s), (0.48 * s, 0.03 * s), (0.48 * s, 0.7 * s), (0.0, 0.7 * s)], (x, y, z), rough=0.3)


def bubbles(origin, color, n=5, spread=0.5, seed=1):
    import random
    rnd = random.Random(seed)
    x, y, z = origin
    for i in range(n):
        sphere(color, (x + rnd.uniform(-spread, spread), y + rnd.uniform(-0.2, 0.2), z + i * 0.35 + rnd.uniform(0, 0.15)),
               r=rnd.uniform(0.06, 0.14), rough=0.2)


def atom(loc, scale=1.0):
    x, y, z = loc
    sphere(P["c"], loc, r=0.38 * scale)
    for i, rot in enumerate([(62, 0, 0), (62, 0, 60), (62, 0, 120)]):
        torus(WHITE, loc, R=1.25 * scale, r=0.035 * scale, rot=rot, rough=0.3)
        a = math.radians(rot[2])
        t = math.radians(40 + i * 110)
        # electron on the ring: ring in the XY plane tilted by rot[0] about X then rot[2] about Z
        px, py, pz = 1.25 * scale * math.cos(t), 1.25 * scale * math.sin(t), 0
        tx = math.radians(rot[0])
        py, pz = py * math.cos(tx), py * math.sin(tx)
        px, py = px * math.cos(a) - py * math.sin(a), px * math.sin(a) + py * math.cos(a)
        sphere(P["b"], (x + px, y + py, z + pz), r=0.14 * scale, rough=0.3)


def globe(loc, r=1.1):
    x, y, z = loc
    g = sphere(P["b"] if False else (0.35, 0.65, 0.95), (x, y, z), r=r, rough=0.4)
    # continents: displaced blobs on the surface
    import random
    rnd = random.Random(4)
    for i in range(9):
        th = rnd.uniform(0, 2 * math.pi)
        ph = rnd.uniform(-0.9, 0.9)
        p = Vector((math.cos(ph) * math.cos(th), math.cos(ph) * math.sin(th), math.sin(ph))) * r
        bpy.ops.mesh.primitive_uv_sphere_add(radius=rnd.uniform(0.28, 0.5) * r, segments=32, ring_count=16)
        o = bpy.context.object
        o.location = Vector(loc) + p * 0.93
        o.scale = (1, 1, 0.25)
        o.rotation_euler = p.to_track_quat("Z", "Y").to_euler()
        finish(o, (0.45, 0.78, 0.40), bevel=0, rough=0.6)
        # keep only the part outside the ocean sphere visually — the flattening does the job at this size
    torus(P["a"], (x, y, z), R=r * 1.18, r=0.05, rot=(90, 0, 25), rough=0.35)
    cyl(P["a"], (x, y, z - r * 1.18 - 0.1), r=0.05, depth=0.25)
    cyl(P["a"], (x, y, z - r * 1.3 - 0.12), r=0.55, depth=0.12)
    return g


def pin(loc, color, s=1.0):
    x, y, z = loc
    sphere(color, (x, y, z + 0.9 * s), r=0.34 * s, rough=0.35)
    cone(color, (x, y, z + 0.45 * s), r1=0.24 * s, depth=0.85 * s, rot=(180, 0, 0), bevel=0)
    sphere(WHITE, (x, y - 0.27 * s, z + 0.98 * s), r=0.11 * s)


def bubble(loc, color, w=1.8, h=1.1, flip=False, rot_z=0):
    x, y, z = loc
    cube(color, (x, y, z), (w, 0.35, h), (0, 0, rot_z), bevel=0.3)
    tail_x = x + (0.45 if flip else -0.45) * w / 2
    cone(color, (tail_x, y, z - h / 2 - 0.15), r1=0.22, depth=0.45, rot=(180, 25 if flip else -25, rot_z), verts=3, bevel=0.02)
    for i in (-1, 0, 1):
        sphere(WHITE, (x + i * 0.4, y - 0.2, z), r=0.11)


def column(loc, h=2.2, color=WHITE):
    x, y, z = loc
    cube(color, (x, y, z + 0.08), (0.75, 0.75, 0.16), bevel=0.03)
    cyl(color, (x, y, z + 0.16 + h / 2), r=0.26, depth=h, verts=16, bevel=0.0)
    cube(color, (x, y, z + 0.24 + h), (0.75, 0.75, 0.16), bevel=0.03)


def hourglass(loc, s=1.0):
    x, y, z = loc
    cyl(P["a"], (x, y, z + 0.06 * s), r=0.62 * s, depth=0.12 * s)
    cyl(P["a"], (x, y, z + 1.74 * s), r=0.62 * s, depth=0.12 * s)
    for a in range(3):
        ang = math.radians(90 + a * 120)
        cyl(P["a"], (x + 0.5 * s * math.cos(ang), y + 0.5 * s * math.sin(ang), z + 0.9 * s), r=0.045 * s, depth=1.6 * s, verts=12)
    prof = [(0.0, 0.12 * s), (0.42 * s, 0.14 * s), (0.44 * s, 0.4 * s), (0.08 * s, 0.9 * s), (0.44 * s, 1.4 * s),
            (0.42 * s, 1.66 * s), (0.0, 1.68 * s)]
    lathe((0.92, 0.96, 1.0), prof, (x, y, z), glass=True)
    lathe(P["b"], [(0.0, 0.15 * s), (0.40 * s, 0.15 * s), (0.30 * s, 0.45 * s), (0.0, 0.62 * s)], (x, y, z), rough=0.8)
    lathe(P["b"], [(0.0, 1.05 * s), (0.30 * s, 1.18 * s), (0.36 * s, 1.36 * s), (0.0, 1.36 * s)], (x, y, z), rough=0.8)


def leaf(loc, color, s=1.0, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=32, ring_count=16)
    o = bpy.context.object
    place(o, loc, rot, (0.55 * s, 1.1 * s, 0.08 * s))
    finish(o, color, bevel=0, rough=0.5)
    cyl(tint(color, 0.7), loc, r=0.03 * s, depth=2.0 * s, rot=(90 + rot[0], rot[1], rot[2]), verts=8, bevel=0)


def dna(loc, turns=2.2, height=3.0, r=0.6):
    x, y, z = loc
    n = 22
    for i in range(n):
        t = i / (n - 1)
        a = t * turns * 2 * math.pi
        zz = z + t * height
        p1 = (x + r * math.cos(a), y + r * math.sin(a), zz)
        p2 = (x - r * math.cos(a), y - r * math.sin(a), zz)
        sphere(P["b"], p1, r=0.13)
        sphere(P["c"], p2, r=0.13)
        if i % 2 == 0:
            mid = ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, zz)
            cyl(WHITE, mid, r=0.04, depth=2 * r, rot=(0, 90, math.degrees(a)), verts=12, bevel=0)


def magnet(loc, s=1.0, rot_z=0):
    x, y, z = loc
    bpy.ops.mesh.primitive_torus_add(major_radius=0.7 * s, minor_radius=0.25 * s, major_segments=64, minor_segments=24)
    o = bpy.context.object
    # cut the lower half off by deleting vertices below z (in local Y after rotation we use the X-Z plane)
    me = o.data
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.y < -0.01], context="VERTS")
    bm.to_mesh(me)
    bm.free()
    place(o, (x, y, z + 1.0 * s), (90, 0, rot_z))
    finish(o, P["a"], bevel=0, rough=0.4)
    ca, sa = math.cos(math.radians(rot_z)), math.sin(math.radians(rot_z))
    for side in (-1, 1):
        dx = side * 0.7 * s
        cyl(P["a"], (x + dx * ca, y + dx * sa, z + 0.65 * s), r=0.25 * s, depth=0.7 * s, bevel=0.01)
        cyl(WHITE, (x + dx * ca, y + dx * sa, z + 0.14 * s), r=0.25 * s, depth=0.32 * s, bevel=0.01)


def bolt(loc, color, s=1.0, rot=(0, 0, 0)):
    pts = [(0.0, 1.0), (-0.5, 0.0), (-0.05, 0.0), (-0.3, -1.0), (0.5, 0.15), (0.05, 0.15), (0.3, 1.0)]
    mesh = bpy.data.meshes.new("bolt")
    mesh.from_pydata([(px * s, 0, pz * s) for px, pz in pts], [], [list(range(len(pts)))])
    o = bpy.data.objects.new("bolt", mesh)
    bpy.context.collection.objects.link(o)
    sol = o.modifiers.new("s", "SOLIDIFY")
    sol.thickness = 0.25 * s
    place(o, loc, rot)
    finish(o, color, bevel=0.03, smooth=False, emit=0.4)


def bulb(loc, s=1.0):
    x, y, z = loc
    sphere(P["c"], (x, y, z + 1.25 * s), r=0.75 * s, rough=0.25, emit=0.6)
    lathe((0.75, 0.75, 0.8), [(0.0, 0.0), (0.18 * s, 0.0), (0.3 * s, 0.1 * s), (0.32 * s, 0.6 * s), (0.4 * s, 0.7 * s),
                              (0.0, 0.7 * s)], (x, y, z), rough=0.3)
    for i in range(3):
        torus((0.62, 0.62, 0.68), (x, y, z + (0.2 + i * 0.14) * s), R=0.32 * s, r=0.03 * s, rough=0.3)


def check(loc, color, s=1.0, rot=(0, 0, 0)):
    pts = [(-0.9, 0.1), (-0.55, 0.45), (-0.25, 0.15), (0.6, 1.0), (0.95, 0.65), (-0.25, -0.55)]
    mesh = bpy.data.meshes.new("chk")
    mesh.from_pydata([(px * s, 0, pz * s) for px, pz in pts], [], [list(range(len(pts)))])
    o = bpy.data.objects.new("chk", mesh)
    bpy.context.collection.objects.link(o)
    sol = o.modifiers.new("s", "SOLIDIFY")
    sol.thickness = 0.3 * s
    place(o, loc, rot)
    finish(o, color, bevel=0.06, smooth=False)


def star(loc, color, s=1.0, rot=(0, 0, 0), points=5, emit=0.3):
    pts = []
    for i in range(points * 2):
        r = s if i % 2 == 0 else s * 0.45
        a = math.pi / 2 + i * math.pi / points
        pts.append((r * math.cos(a), 0, r * math.sin(a)))
    mesh = bpy.data.meshes.new("star")
    mesh.from_pydata(pts, [], [list(range(len(pts)))])
    o = bpy.data.objects.new("star", mesh)
    bpy.context.collection.objects.link(o)
    sol = o.modifiers.new("s", "SOLIDIFY")
    sol.thickness = 0.22 * s
    place(o, loc, rot)
    finish(o, color, bevel=0.04, smooth=False, emit=emit)


def puzzle_block(loc, color, s=1.0, rot_z=0):
    x, y, z = loc
    cube(color, (x, y, z + 0.5 * s), (s, s, s), (0, 0, rot_z), bevel=0.12 * s)
    sphere(color, (x, y, z + 1.05 * s), r=0.22 * s)


# ---------------------------------------------------------------- scenes (centered slightly right; left side stays calm
# for the card's tag, top-right for the duration chip)

def sc_matematik_0():
    cube(P["a"], (-0.2, 0.3, 0.6), (1.2, 1.2, 1.2), (0, 0, 20), bevel=0.1)
    cone(P["b"], (1.45, -0.2, 0.7), r1=0.9, depth=1.4, rot=(0, 0, 10), verts=4, bevel=0.05)
    sphere(P["c"], (0.7, -1.4, 0.55), r=0.55)
    torus((0.35, 0.75, 0.95), (-1.6, -0.9, 0.14), R=0.5, r=0.14)
    cyl(WHITE, (2.6, 0.9, 0.45), r=0.4, depth=0.9)
    lights_camera(target=(0.4, -0.2, 0.6), dist=8.5)


def sc_matematik_1():
    # abacus
    x0 = 0.4
    cube(P["a"], (x0 - 2.0, 0, 1.2), (0.25, 0.5, 2.6), bevel=0.06)
    cube(P["a"], (x0 + 2.0, 0, 1.2), (0.25, 0.5, 2.6), bevel=0.06)
    cube(P["a"], (x0, 0, 0.1), (4.6, 0.8, 0.2), bevel=0.06)
    colors = [P["b"], P["c"], (0.35, 0.75, 0.95), (0.45, 0.8, 0.45)]
    for row in range(4):
        zz = 0.55 + row * 0.6
        cyl((0.85, 0.85, 0.85), (x0, 0, zz), r=0.03, depth=3.8, rot=(0, 90, 0), verts=12, bevel=0)
        k = [5, 3, 6, 2][row]
        for i in range(k):
            xx = x0 - 1.65 + i * 0.36 + (0 if i < k - 1 else 0.9)
            bpy.ops.mesh.primitive_uv_sphere_add(radius=0.2, segments=32, ring_count=16, location=(xx, 0, zz))
            o = bpy.context.object
            o.scale = (0.8, 1, 1)
            finish(o, colors[row], bevel=0, rough=0.35)
    lights_camera(target=(0.4, 0, 1.2), dist=8.5, elev=12, azim=-20)


def sc_matematik_2():
    # set square + ruler + pencil
    tri = bpy.data.meshes.new("tri")
    tri.from_pydata([(0, 0, 0), (2.4, 0, 0), (0, 2.4 * 0.6, 0)], [], [[0, 1, 2]])
    o = bpy.data.objects.new("tri", tri)
    bpy.context.collection.objects.link(o)
    o.modifiers.new("s", "SOLIDIFY").thickness = 0.12
    place(o, (-0.6, -0.4, 0.07), (0, 0, 15))
    finish(o, P["b"], bevel=0.04, smooth=False, rough=0.35)
    cube(P["a"], (0.9, 0.9, 0.08), (3.6, 0.6, 0.12), (0, 0, -12), bevel=0.03)
    for i in range(12):
        cube(WHITE, (0.9 - 1.6 * math.cos(math.radians(-12)) + i * 0.28 * math.cos(math.radians(-12)),
                     0.9 - 1.6 * math.sin(math.radians(-12)) + i * 0.28 * math.sin(math.radians(-12)) + 0.18, 0.15),
             (0.04, 0.2 if i % 2 else 0.3, 0.02), (0, 0, -12), bevel=0)
    pencil((1.5, -1.2, 0.12), (0, 90, 25))
    sphere(P["c"], (-1.6, 1.4, 0.45), r=0.45)
    lights_camera(target=(0.3, 0, 0.2), dist=8.0, elev=48, azim=-15)


def sc_fen_0():
    flask((0.3, 0.2, 0), (0.9, 0.97, 1.0), P["b"], scale=1.4)
    beaker((-1.2, -0.6, 0), P["c"], scale=1.0)
    bubbles((0.3, 0.2, 2.5), (0.75, 0.95, 1.0), n=4, spread=0.25)
    sphere(P["a"], (1.7, -0.8, 0.35), r=0.35)
    cyl(P["a"], (2.2, 0.6, 0.6), r=0.18, depth=1.2)
    lights_camera(target=(0.3, -0.2, 1.0), dist=8.2, elev=16)


def sc_fen_1():
    atom((0.4, 0, 1.5), scale=1.15)
    sphere(P["a"], (-1.6, 0.6, 0.3), r=0.3)
    sphere(P["c"], (2.4, 0.5, 0.25), r=0.25)
    lights_camera(target=(0.4, 0, 1.3), dist=8.4, elev=28)


def sc_fen_2():
    # potted plant + sun
    x = 0.2
    lathe(P["c"], [(0.0, 0.0), (0.45, 0.0), (0.62, 0.9), (0.7, 0.92), (0.7, 1.05), (0.0, 1.05)], (x, 0, 0), rough=0.6)
    cyl((0.45, 0.3, 0.2), (x, 0, 1.0), r=0.6, depth=0.06, bevel=0)
    cyl((0.25, 0.55, 0.25), (x, 0, 1.6), r=0.05, depth=1.2, verts=12, bevel=0)
    for i, (rz, ry, zz) in enumerate([(0, 35, 1.5), (180, 35, 1.8), (90, 30, 2.1), (270, 40, 1.35)]):
        a = math.radians(rz)
        leaf((x + 0.45 * math.cos(a), 0.45 * math.sin(a), zz), (0.40, 0.75, 0.38), s=0.42, rot=(0, ry, rz + 90))
    sphere(P["c"], (-1.9, 0.8, 2.4), r=0.5, emit=1.0, rough=0.3)
    for i in range(8):
        a = math.radians(i * 45)
        cyl(P["c"], (-1.9 + 0.8 * math.cos(a), 0.8, 2.4 + 0.8 * math.sin(a)), r=0.06, depth=0.3, rot=(0, 90 - i * 45, 0),
            verts=12, emit=1.0)
    sphere(P["a"], (2.0, -0.6, 0.3), r=0.3)
    lights_camera(target=(0.1, 0, 1.4), dist=8.6, elev=10)


def sc_fizik_0():
    magnet((0.2, 0, 0), s=1.3, rot_z=10)
    for i, (x, y) in enumerate([(-1.7, -0.9), (-1.3, -1.5), (1.9, -1.0), (2.3, -0.4)]):
        sphere((0.7, 0.72, 0.78), (x, y, 0.2), r=0.2, rough=0.25)
    bolt((2.4, 0.8, 1.6), P["c"], s=0.8, rot=(0, -10, 15))
    lights_camera(target=(0.3, -0.2, 1.0), dist=8.2, elev=18)


def sc_fizik_1():
    # pendulum + planet with ring
    cube(P["b"], (0, 0, 0.1), (3.2, 1.0, 0.2), bevel=0.05)
    for x in (-1.3, 1.3):
        cyl(WHITE, (x, 0, 1.35), r=0.06, depth=2.5, verts=16)
    cyl(WHITE, (0, 0, 2.6), r=0.06, depth=2.66, rot=(0, 90, 0), verts=16)
    for i, x in enumerate([-0.75, -0.25, 0.25, 0.75]):
        cyl((0.3, 0.3, 0.35), (x, 0, 1.85), r=0.012, depth=1.5, verts=8, bevel=0)
        sphere(P["a"] if i % 2 else P["c"], (x, 0, 1.05), r=0.24, rough=0.2)
    sphere((0.45, 0.6, 0.95), (2.6, 1.0, 1.4), r=0.45)
    torus(P["c"], (2.6, 1.0, 1.4), R=0.75, r=0.05, rot=(70, 10, 0))
    lights_camera(target=(0.5, 0, 1.3), dist=8.6, elev=12, azim=-25)


def sc_kimya_0():
    flask((-0.6, 0.3, 0), (0.92, 0.97, 1.0), P["b"], scale=1.2)
    flask((0.9, -0.3, 0), (0.92, 0.97, 1.0), P["c"], scale=0.9)
    bubbles((-0.6, 0.3, 2.1), (1.0, 0.85, 0.9), n=4, spread=0.2, seed=3)
    # molecule
    c = (2.3, 0.4, 1.3)
    sphere(P["a"], c, r=0.32)
    for d in [(0.7, 0, 0.3), (-0.4, 0, 0.6), (0.1, 0, -0.75)]:
        e = (c[0] + d[0], c[1] + d[1], c[2] + d[2])
        sphere(WHITE, e, r=0.2)
        mid = Vector(c).lerp(Vector(e), 0.5)
        dv = Vector(e) - Vector(c)
        bpy.ops.mesh.primitive_cylinder_add(radius=0.05, depth=dv.length, vertices=12, location=mid)
        o = bpy.context.object
        o.rotation_euler = dv.to_track_quat("Z", "Y").to_euler()
        finish(o, (0.8, 0.8, 0.85), bevel=0)
    lights_camera(target=(0.5, 0, 1.0), dist=8.4, elev=15)


def sc_biyoloji_0():
    dna((0.3, 0, 0.3))
    leaf((-1.6, 0.8, 0.1), (0.40, 0.75, 0.38), s=0.7, rot=(0, 0, -40))
    sphere(P["c"], (2.2, -0.5, 0.35), r=0.35)
    lights_camera(target=(0.3, 0, 1.75), dist=10.2, elev=10)


def sc_biyoloji_1():
    # cell: see-through membrane, nucleus + organelles inside
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1.6, segments=64, ring_count=32, location=(0.3, 0, 0.75))
    o = bpy.context.object
    o.scale = (1.25, 1.0, 0.5)
    finish(o, (0.75, 0.92, 0.65), bevel=0, glass=True)
    sphere(P["a"], (0.5, 0, 0.8), r=0.45, rough=0.4)
    for (x, y) in [(-0.9, 0.3), (-0.5, -0.6), (1.4, 0.4), (1.3, -0.5)]:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.22, segments=32, ring_count=16, location=(x, y, 0.75))
        m = bpy.context.object
        m.scale = (1.6, 0.8, 0.7)
        m.rotation_euler = (0, 0, math.radians(30 * x))
        finish(m, P["b"], bevel=0, rough=0.4)
    for (x, y) in [(-0.2, 0.7), (0.0, -0.8), (1.0, 0.9), (-1.2, -0.2)]:
        sphere(P["c"], (x, y, 0.8), r=0.09)
    leaf((-2.2, 0.6, 0.1), (0.40, 0.75, 0.38), s=0.5, rot=(0, 0, -20))
    lights_camera(target=(0.3, 0, 0.7), dist=8.0, elev=35)


def sc_turkce_0():
    book((0.2, 0.2, 0.14), P["a"], rot=(0, 0, 8))
    book((0.25, 0.15, 0.43), P["b"], size=(1.5, 1.1, 0.28), rot=(0, 0, -6))
    book((0.15, 0.2, 0.72), P["c"], size=(1.4, 1.05, 0.26), rot=(0, 0, 14))
    pencil((1.9, -0.9, 0.12), (0, 90, 30))
    cyl((0.35, 0.75, 0.95), (-1.8, -0.6, 0.55), r=0.42, depth=1.1)
    for i, c in enumerate([P["c"], P["b"], P["a"]]):
        cyl(c, (-1.8 + (i - 1) * 0.15, -0.6, 1.3), r=0.06, depth=0.8, rot=(0, (i - 1) * 12, 0), verts=6, bevel=0)
    lights_camera(target=(0.1, -0.2, 0.6), dist=7.6, elev=22)


def sc_turkce_1():
    # open book
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1)
        o = bpy.context.object
        o.scale = (1.2, 1.6, 0.06)
        bpy.ops.object.transform_apply(scale=True)
        bend = o.modifiers.new("b", "SIMPLE_DEFORM")
        bend.deform_method = "BEND"
        bend.angle = math.radians(-25 * side)
        bend.deform_axis = "Y"
        place(o, (side * 0.62 + 0.3, 0, 0.32), (0, side * -8, 0))
        finish(o, (0.98, 0.96, 0.90), bevel=0.02, smooth=False)
        for line in range(5):
            cube((0.75, 0.75, 0.8), (side * 0.62 + 0.3, -0.9 + line * 0.38, 0.36 + 0.02), (0.8, 0.05, 0.02),
                 (0, side * -8, 0), bevel=0)
    cube(P["a"], (0.3, 0, 0.18), (2.7, 3.4, 0.12), bevel=0.04)
    pencil((2.2, -0.6, 0.15), (0, 90, 60))
    star((-1.7, 0.6, 1.3), P["b"], s=0.4, rot=(0, 0, 20))
    lights_camera(target=(0.3, 0, 0.4), dist=7.5, elev=42)


def sc_sosyal_0():
    globe((0.2, 0, 1.6))
    pin((1.9, -0.8, 0), P["c"], s=1.0)
    book((-1.8, -0.2, 0.14), P["b"], size=(1.2, 0.9, 0.24), rot=(0, 0, -15))
    lights_camera(target=(0.3, -0.2, 1.3), dist=9.0, elev=14)


def sc_sosyal_1():
    # map with pins + compass
    cube((0.96, 0.92, 0.80), (0.2, 0.1, 0.05), (4.2, 2.8, 0.06), (0, 0, -5), bevel=0.02)
    for (x, y, sx, sy) in [(-0.8, 0.4, 1.4, 0.9), (0.9, -0.3, 1.2, 1.0), (0.7, 0.8, 0.6, 0.4)]:
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, segments=32, ring_count=16, location=(x, y, 0.08))
        o = bpy.context.object
        o.scale = (sx, sy, 0.06)
        finish(o, (0.55, 0.80, 0.45), bevel=0, rough=0.7)
    pin((-0.6, 0.3, 0.08), P["c"], s=0.8)
    pin((1.0, -0.4, 0.08), P["a"], s=0.7)
    cyl(P["b"], (2.4, -1.3, 0.12), r=0.55, depth=0.16)
    cyl(WHITE, (2.4, -1.3, 0.2), r=0.46, depth=0.04)
    cone(P["c"], (2.4, -1.1, 0.25), r1=0.09, depth=0.45, rot=(-90, 0, 0), verts=4, bevel=0)
    cone((0.3, 0.3, 0.35), (2.4, -1.5, 0.25), r1=0.09, depth=0.45, rot=(90, 0, 0), verts=4, bevel=0)
    lights_camera(target=(0.4, -0.2, 0.2), dist=7.8, elev=50)


def sc_tarih_0():
    cube(WHITE, (0.4, 0, 0.12), (3.6, 1.6, 0.24), bevel=0.04)
    for x in (-0.9, 0.0, 0.9, 1.8):
        column((x - 0.05, 0, 0.24), h=1.9)
    cube(WHITE, (0.4, 0, 2.55), (3.6, 1.6, 0.25), bevel=0.04)
    tri = bpy.data.meshes.new("pd")
    tri.from_pydata([(-1.8, 0, 0), (1.8, 0, 0), (0, 0, 0.8)], [], [[0, 1, 2]])
    o = bpy.data.objects.new("pd", tri)
    bpy.context.collection.objects.link(o)
    sol = o.modifiers.new("s", "SOLIDIFY")
    sol.thickness = 1.5
    sol.offset = 0
    place(o, (0.4, 0, 2.68))
    finish(o, P["a"], bevel=0.04, smooth=False)
    hourglass((-2.3, -1.0, 0), s=0.75)
    lights_camera(target=(0.2, 0, 1.5), dist=10.6, elev=14, azim=-28)


def sc_tarih_1():
    hourglass((0.3, 0, 0), s=1.3)
    for i in range(3):
        cyl(P["b"], (-1.6 + i * 0.12, -0.7, 0.06 + i * 0.12), r=0.38, depth=0.1, verts=32)  # coins
    book((2.0, -0.4, 0.14), P["a"], size=(1.2, 0.9, 0.24), rot=(0, 0, 20))
    lights_camera(target=(0.3, -0.2, 1.1), dist=8.2, elev=15)


def sc_ingilizce_0():
    bubble((-0.6, 0.3, 1.9), P["a"], w=2.0, h=1.15)
    bubble((1.4, -0.4, 1.0), P["b"], w=1.7, h=1.0, flip=True)
    globe((-1.9, -1.0, 0.7), r=0.5)
    lights_camera(target=(0.2, 0, 1.3), dist=8.6, elev=10, azim=-15)


def sc_ingilizce_1():
    book((-0.4, 0.2, 0.14), P["a"], rot=(0, 0, 12))
    book((-0.35, 0.15, 0.43), (0.35, 0.75, 0.95), size=(1.5, 1.1, 0.28), rot=(0, 0, -4))
    bubble((1.4, 0.4, 1.6), P["b"], w=1.6, h=0.95, flip=True)
    pin((2.4, -1.0, 0), P["c"], s=0.7)
    lights_camera(target=(0.4, 0, 0.9), dist=8.0, elev=16)


def sc_din_0():
    # open book on a low reading stand + small lantern + stars
    cube(P["a"], (0.3, 0, 0.35), (2.9, 2.2, 0.12), (0, 0, 0), bevel=0.04)
    for x in (-0.9, 1.5):
        for y in (-0.8, 0.8):
            cyl(P["a"], (x, y, 0.15), r=0.08, depth=0.3, verts=12)
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(size=1)
        o = bpy.context.object
        o.scale = (1.0, 1.4, 0.06)
        bpy.ops.object.transform_apply(scale=True)
        bend = o.modifiers.new("b", "SIMPLE_DEFORM")
        bend.deform_method = "BEND"
        bend.angle = math.radians(-25 * side)
        bend.deform_axis = "Y"
        place(o, (side * 0.52 + 0.3, 0, 0.5), (0, side * -10, 0))
        finish(o, (0.98, 0.95, 0.86), bevel=0.02, smooth=False)
    cube(P["b"], (0.3, 0, 0.44), (2.3, 1.6, 0.06), bevel=0.02)
    star((-1.6, 0.6, 2.1), P["c"], s=0.32, rot=(0, 0, 10))
    star((2.3, 0.6, 2.5), P["c"], s=0.22, rot=(0, 0, -10))
    star((2.4, -0.5, 1.3), P["c"], s=0.16)
    lights_camera(target=(0.3, 0, 0.9), dist=8.0, elev=30)


def sc_din_1():
    # lantern
    x = 0.3
    cyl(P["a"], (x, 0, 0.1), r=0.6, depth=0.2)
    lathe((1.0, 0.85, 0.5), [(0.0, 0.2), (0.45, 0.25), (0.55, 0.9), (0.45, 1.6), (0.0, 1.65)], (x, 0, 0), rough=0.3,
          emit=1.2)
    for a in range(6):
        ang = math.radians(a * 60)
        cyl(P["a"], (x + 0.52 * math.cos(ang), 0.52 * math.sin(ang), 0.9), r=0.04, depth=1.5, verts=8, rot=(0, 0, 0))
    cone(P["a"], (x, 0, 2.0), r1=0.65, depth=0.7, verts=6, bevel=0.02)
    torus(P["a"], (x, 0, 2.5), R=0.18, r=0.05, rot=(90, 0, 0))
    star((-1.6, 0.6, 2.0), P["c"], s=0.3)
    star((2.2, 0.5, 2.4), P["c"], s=0.22)
    book((2.0, -0.7, 0.14), P["b"], size=(1.1, 0.8, 0.22), rot=(0, 0, 25))
    lights_camera(target=(0.4, 0, 1.2), dist=8.2, elev=12)


def sc_genel_0():
    bulb((0.3, 0, 0), s=1.2)
    check((-1.7, -0.5, 0.9), P["b"], s=0.7, rot=(0, 0, 10))
    star((2.2, 0.3, 2.0), P["b"], s=0.35)
    sphere(P["a"], (2.0, -0.8, 0.3), r=0.3)
    lights_camera(target=(0.3, 0, 1.3), dist=8.4, elev=12)


def sc_genel_1():
    book((-0.5, 0.2, 0.14), P["a"], rot=(0, 0, 10))
    check((0.9, -0.3, 1.1), P["c"], s=0.9, rot=(0, 0, 0))
    pencil((-1.0, -1.1, 0.12), (0, 90, -20))
    star((2.3, 0.6, 2.0), P["b"], s=0.3)
    lights_camera(target=(0.3, 0, 0.9), dist=8.0, elev=16)


def sc_etkinlik_0():
    cols = [P["a"], P["b"], P["c"], (0.35, 0.75, 0.95)]
    pos = [(-0.6, 0.2, 0, 10), (0.55, 0.4, 0, -12), (0.0, 0.3, 1.0, 25), (1.5, -0.6, 0, 30)]
    for (x, y, z, r), c in zip(pos, cols):
        puzzle_block((x, y, z), c, s=1.0, rot_z=r)
    torus(P["c"], (-2.0, -0.7, 0.15), R=0.45, r=0.15)
    lights_camera(target=(0.3, 0, 0.9), dist=8.4, elev=18)


def sc_etkinlik_1():
    # stacking rings toy
    cyl(P["a"], (0.3, 0, 0.1), r=0.9, depth=0.2)
    cyl(WHITE, (0.3, 0, 1.3), r=0.1, depth=2.4, verts=24)
    for i, c in enumerate([P["c"], P["b"], (0.45, 0.8, 0.45), (0.35, 0.65, 0.95)]):
        torus(c, (0.3, 0, 0.42 + i * 0.4), R=0.75 - i * 0.12, r=0.2)
    sphere(P["c"], (0.3, 0, 2.6), r=0.22)
    puzzle_block((-1.9, -0.6, 0), P["b"], s=0.7, rot_z=20)
    puzzle_block((2.2, -0.5, 0), (0.35, 0.65, 0.95), s=0.6, rot_z=-15)
    lights_camera(target=(0.3, 0, 1.2), dist=8.4, elev=14)


SCENES = {name[3:].replace("_", "-"): fn for name, fn in globals().items() if name.startswith("sc_")}


def render(key, out):
    subject = key.rsplit("-", 1)[0]
    P.clear()
    P.update(PALETTES[subject])
    _mats.clear()
    reset()
    ground()
    SCENES[key]()
    bpy.context.scene.render.filepath = str(out / f"{key}.png")
    bpy.ops.render.render(write_still=True)
    print("rendered", key)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = Path(argv[0] if argv else "/tmp/covers")
    out.mkdir(parents=True, exist_ok=True)
    keys = argv[1:] or sorted(SCENES)
    for k in keys:
        render(k, out)


main()
