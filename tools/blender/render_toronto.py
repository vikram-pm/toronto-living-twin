"""Golden-hour render of downtown Toronto from the OpenUSD export.

Blender: Scripting tab -> Open this file -> set USD_PATH below -> Run Script.  (Blender 4.2+; Cycles)
Or headless:  blender -b -P render_toronto.py -- /path/to/usd-downtown/toronto.usda

After the USD importer converts Y-up to Z-up: x = east, y = north, z = up, metres from King & Bay.
"""
import bpy, math, sys, os
from mathutils import Vector

USD_PATH = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.expanduser('~/Downloads/usd-downtown/toronto.usda')
OUT = os.environ.get('OUT') or os.path.join(os.path.dirname(USD_PATH), 'toronto_render.png')
SHOT = os.environ.get('SHOT', 'lake')   # 'lake' (from over the water at golden hour) or 'aerial' (high oblique over the core)
SAMPLES = int(os.environ.get('SAMPLES', 256))
SCALE = int(os.environ.get('SCALE', 100))  # render size in percent of 2560x1440

# ---------------------------------------------------------------- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.wm.usd_import(filepath=USD_PATH, import_materials=True, import_usd_preview=True, scale=1.0)
objs = [o for o in sc.objects if o.type == 'MESH']
for o in objs:
    o.data.shade_flat() if hasattr(o.data, 'shade_flat') else None

def node_mat(name):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear(); out = nt.nodes.new('ShaderNodeOutputMaterial'); bs = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bs.outputs[0], out.inputs[0]); return m, nt, bs

def attr(nt, name='displayColor'):
    a = nt.nodes.new('ShaderNodeVertexColor'); a.layer_name = name; return a

# Facades: the bake's facade colour, with windows by floor (3.5 m) and bay (2.8 m) in world space.
fac, nt, bs = node_mat('Facade')
col = attr(nt); geo = nt.nodes.new('ShaderNodeNewGeometry'); sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Position'], sep.inputs[0])
add = nt.nodes.new('ShaderNodeMath'); add.operation = 'ADD'; nt.links.new(sep.outputs[0], add.inputs[0]); nt.links.new(sep.outputs[1], add.inputs[1])
def wave(src, period, width):
    m = nt.nodes.new('ShaderNodeMath'); m.operation = 'PINGPONG'; m.inputs[1].default_value = period / 2; nt.links.new(src, m.inputs[0])
    g = nt.nodes.new('ShaderNodeMath'); g.operation = 'GREATER_THAN'; g.inputs[1].default_value = period / 2 * (1 - width); nt.links.new(m.outputs[0], g.inputs[0]); return g.outputs[0]
win = nt.nodes.new('ShaderNodeMath'); win.operation = 'MULTIPLY'
nt.links.new(wave(sep.outputs[2], 3.5, 0.55), win.inputs[0]); nt.links.new(wave(add.outputs[0], 2.8, 0.7), win.inputs[1])
# no windows on roofs: facing up
nz = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Normal'], nz.inputs[0])
wall = nt.nodes.new('ShaderNodeMath'); wall.operation = 'LESS_THAN'; wall.inputs[1].default_value = 0.5; nt.links.new(nz.outputs[2], wall.inputs[0])
mask = nt.nodes.new('ShaderNodeMath'); mask.operation = 'MULTIPLY'; nt.links.new(win.outputs[0], mask.inputs[0]); nt.links.new(wall.outputs[0], mask.inputs[1])
glass = nt.nodes.new('ShaderNodeMix'); glass.data_type = 'RGBA'; glass.inputs['B'].default_value = (0.05, 0.07, 0.09, 1)
nt.links.new(mask.outputs[0], glass.inputs['Factor']); nt.links.new(col.outputs['Color'], glass.inputs['A']); nt.links.new(glass.outputs['Result'], bs.inputs['Base Color'])
rough = nt.nodes.new('ShaderNodeMapRange'); rough.inputs['To Min'].default_value = 0.75; rough.inputs['To Max'].default_value = 0.08; nt.links.new(mask.outputs[0], rough.inputs[0]); nt.links.new(rough.outputs[0], bs.inputs['Roughness'])
# warm lit windows (a few) for golden hour
lit = nt.nodes.new('ShaderNodeTexWhiteNoise'); lit.noise_dimensions = '3D'
snap = nt.nodes.new('ShaderNodeVectorMath'); snap.operation = 'SNAP'; snap.inputs[1].default_value = (2.8, 2.8, 3.5); nt.links.new(geo.outputs['Position'], snap.inputs[0]); nt.links.new(snap.outputs[0], lit.inputs[0])
few = nt.nodes.new('ShaderNodeMath'); few.operation = 'GREATER_THAN'; few.inputs[1].default_value = 0.86; nt.links.new(lit.outputs[0], few.inputs[0])
em = nt.nodes.new('ShaderNodeMath'); em.operation = 'MULTIPLY'; nt.links.new(few.outputs[0], em.inputs[0]); nt.links.new(mask.outputs[0], em.inputs[1])
bs.inputs['Emission Color'].default_value = (1.0, 0.72, 0.42, 1); nt.links.new(em.outputs[0], bs.inputs['Emission Strength'])

ground, nt, bs = node_mat('Ground'); nt.links.new(attr(nt).outputs['Color'], bs.inputs['Base Color']); bs.inputs['Roughness'].default_value = 0.92
water, nt, bs = node_mat('Lake')
bs.inputs['Base Color'].default_value = (0.03, 0.09, 0.12, 1); bs.inputs['Roughness'].default_value = 0.04; bs.inputs['IOR'].default_value = 1.33
n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 0.08; n.inputs['Detail'].default_value = 8
b = nt.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value = 0.08; nt.links.new(n.outputs['Fac'], b.inputs['Height']); nt.links.new(b.outputs['Normal'], bs.inputs['Normal'])

for o in objs:
    p = o.name.lower(); m = fac if p.startswith('b_') else water if (p.startswith('w_') or 'lake' in p) else ground
    o.data.materials.clear(); o.data.materials.append(m)
    if p.startswith('roads_'): o.visible_shadow = False

# ---------------------------------------------------------------- CN Tower
# The open data only has the tower's footprint extruded to 553 m (a slab). Cut that out and build the real silhouette.
import bmesh
CN = Vector((-435.0, -678.0))   # 43.6426 N, 79.3871 W in the King & Bay frame (x east, y north)
for o in objs:
    if not o.name.lower().startswith('b_'): continue
    mw = o.matrix_world; bm = bmesh.new(); bm.from_mesh(o.data)
    kill = [v for v in bm.verts if ((mw @ v.co).xy - CN).length < 32 and (mw @ v.co).z > 40]
    if kill:
        bmesh.ops.delete(bm, geom=list({f for v in kill for f in v.link_faces}), context='FACES'); bm.to_mesh(o.data); print('cut CN Tower slab from', o.name)
    bm.free()
base_z = 4.0
conc, nt, bs = node_mat('CN concrete'); bs.inputs['Base Color'].default_value = (0.62, 0.61, 0.58, 1); bs.inputs['Roughness'].default_value = 0.7
podm, nt, bs = node_mat('CN pod'); bs.inputs['Base Color'].default_value = (0.08, 0.09, 0.1, 1); bs.inputs['Roughness'].default_value = 0.15; bs.inputs['Metallic'].default_value = 0.6
def part(prim, z0, z1, r0, r1, mat, verts=48):
    bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r0, radius2=r1, depth=z1 - z0, location=(CN.x, CN.y, base_z + (z0 + z1) / 2))
    ob = bpy.context.active_object; ob.name = 'CN_' + prim; ob.data.materials.append(mat); return ob
part('shaft', 0, 335, 33, 9, conc, 3)            # Y-shaped base reads as a tapering triangle from afar
part('core', 0, 457, 7.5, 6.5, conc)
part('pod_skirt', 335, 342, 9, 20, conc)
part('pod', 342, 362, 20, 21, podm)
part('pod_roof', 362, 370, 21, 8, conc)
part('skypod', 445, 452, 6.5, 8.5, podm)
part('antenna', 457, 553, 2.4, 0.4, conc, 16)

# Lake: carry the water plane to the horizon.
for o in objs:
    if 'lake' in o.name.lower(): o.scale = (12, 12, 1)

# ---------------------------------------------------------------- light
w = bpy.data.worlds.new('Sky'); sc.world = w; w.use_nodes = True; wn = w.node_tree; wn.nodes.clear()
sky = wn.nodes.new('ShaderNodeTexSky'); bg = wn.nodes.new('ShaderNodeBackground'); wo = wn.nodes.new('ShaderNodeOutputWorld')
for t in ('NISHITA', 'MULTIPLE_SCATTERING', 'SINGLE_SCATTERING', 'HOSEK_WILKIE'):
    try: sky.sky_type = t; break
    except TypeError: pass
sun_el, sun_az = math.radians(7), math.radians(245)   # low sun in the west-southwest: warm light on the towers' south faces
for k, v in (('sun_elevation', sun_el), ('sun_rotation', sun_az), ('altitude', 300.0), ('air_density', 1.4), ('dust_density', 2.5)):
    if hasattr(sky, k): setattr(sky, k, v)
wn.links.new(sky.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = 0.35; wn.links.new(bg.outputs[0], wo.inputs[0])
sd = bpy.data.lights.new('Sun', 'SUN'); sd.energy = 4.5; sd.angle = math.radians(0.6); sd.color = (1.0, 0.78, 0.55)
sun = bpy.data.objects.new('Sun', sd); sc.collection.objects.link(sun)
sun.rotation_euler = (math.pi / 2 - sun_el, 0, sun_az + math.pi / 2)

# ---------------------------------------------------------------- camera
cd = bpy.data.cameras.new('Camera'); cam = bpy.data.objects.new('Camera', cd); sc.collection.objects.link(cam); sc.camera = cam
if SHOT == 'lake':   # from over the water south-west of the Islands, CN Tower and the Financial District in frame
    cam.location, target, cd.lens = Vector((-1700, -3300, 60)), Vector((-150, -150, 140)), 70
else:
    cam.location, target, cd.lens = Vector((-2600, -2400, 1500)), Vector((0, 0, 60)), 50
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
cd.clip_start, cd.clip_end = 5, 30000; cd.dof.use_dof = False

# ---------------------------------------------------------------- render
sc.render.engine = 'CYCLES'; cy = sc.cycles; cy.samples = SAMPLES; cy.use_denoising = True
try:
    pr = bpy.context.preferences.addons['cycles'].preferences
    for dev in ('OPTIX', 'CUDA', 'METAL', 'HIP', 'ONEAPI'):
        try: pr.compute_device_type = dev; pr.get_devices(); break
        except TypeError: pass
    for d in pr.devices: d.use = True
    cy.device = 'GPU' if any(d.type != 'CPU' for d in pr.devices) else 'CPU'
except Exception as e: print('GPU setup skipped:', e)
sc.render.resolution_x, sc.render.resolution_y = 2560, 1440; sc.render.resolution_percentage = SCALE
try: sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Punchy'
except TypeError: sc.view_settings.view_transform = 'Filmic'
sc.view_settings.exposure = 0.3
w.mist_settings.start, w.mist_settings.depth = 1500, 9000
sc.render.filepath = OUT; sc.render.image_settings.file_format = 'PNG'
print('Scene ready:', len(objs), 'meshes; camera', SHOT, '-> rendering to', OUT)
if bpy.app.background: bpy.ops.render.render(write_still=True)
