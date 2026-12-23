"""Vyrenderuje kontrolní pohledy na hotový .glb (Cycles na procesoru, malé rozlišení).

Spuštění: python3 tools/blender/nahled.py model.glb cílová_složka [pohled …] [--vitr 1] [--svinute] [--natoc 0] [--vzorku 24]
Pohledy: bok, prid, zad, shora, paluba, hra, zblizka_zad, zblizka_prid
"""
import json, math, os, struct, sys
import bpy
from mathutils import Matrix, Vector

arg, volby = [], {'vitr': '1', 'natoc': '0', 'vzorku': '24', 'sirka': '960'}
it = iter(sys.argv[1:])
for a in it:
    if a == '--svinute': volby['svinute'] = '1'
    elif a.startswith('--'): volby[a[2:]] = next(it)
    else: arg.append(a)
vstup, cil, *vyber = arg
os.makedirs(cil, exist_ok=True)
b2 = lambda p: Vector((p[0], -p[2], p[1]))                 # hra (Y nahoru) -> Blender (Z nahoru)

# pohled: (kamera, cíl, ohnisko)
POHLEDY = {
    'bok': ((6, 17, -118), (6, 21.5, 0), 62), 'prid': ((72, 16, -62), (6, 20, 0), 52), 'zad': ((-74, 18, 58), (-2, 20, 0), 52),
    'shora': ((-42, 72, 62), (4, 13, 0), 50), 'paluba': ((22, 25, 27), (1, 3.5, 0), 40), 'hra': ((-60, 80, -115), (4, 15, 0), 50),
    'zblizka_zad': ((-38, 9, 17), (-19, 4.6, 0), 50), 'zblizka_prid': ((37, 9, 19), (18, 5, 0), 48),
}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=vstup)
S = bpy.context.scene
syrove = open(vstup, 'rb').read()
BARVY = {m['name']: m['pbrMetallicRoughness'].get('baseColorFactor', [1, 1, 1, 1]) for m in json.loads(syrove[20:20 + struct.unpack('<I', syrove[12:16])[0]])['materials']}
for o in bpy.data.objects:
    svin = 'svinut' in o.name
    if svin != ('svinute' in volby) and (svin or o.name.startswith(('plachty', 'kosatky', 'vratiplachta'))): o.hide_render = True
    if o.type == 'MESH' and o.data.shape_keys:
        k = o.data.shape_keys.key_blocks[-1]; k.slider_min = -1; k.value = float(volby['vitr'])
    if o.name.startswith('rahna_'): o.rotation_mode = 'XYZ'; o.rotation_euler.z = math.radians(float(volby['natoc']))

for m in bpy.data.materials:                               # barvy vrcholů násobí základní barvu stejně jako ve three.js
    if not m.node_tree: continue
    nt = m.node_tree; p = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not p: continue
    zakl = BARVY.get(m.name.split('.')[0], [1, 1, 1, 1])
    at = nt.nodes.new('ShaderNodeVertexColor'); at.layer_name = 'COLOR_0' if not bpy.data.meshes[0].color_attributes else bpy.data.meshes[0].color_attributes[0].name
    mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1; mx.inputs[6].default_value = zakl
    nt.links.new(at.outputs[0], mx.inputs[7]); nt.links.new(mx.outputs[2], p.inputs['Base Color'])
    if m.name in ('platno', 'latka'):                      # plátno trochu prosvítá
        tr = nt.nodes.new('ShaderNodeBsdfTranslucent'); sm = nt.nodes.new('ShaderNodeMixShader'); sm.inputs[0].default_value = .28; out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
        nt.links.new(mx.outputs[2], tr.inputs[0]); nt.links.new(p.outputs[0], sm.inputs[1]); nt.links.new(tr.outputs[0], sm.inputs[2]); nt.links.new(sm.outputs[0], out.inputs[0])
    else:                                                  # rub neoboustranných ploch hra nekreslí -> odhalí díry a obrácené plochy
        ge = nt.nodes.new('ShaderNodeNewGeometry'); lp = nt.nodes.new('ShaderNodeLightPath'); mu = nt.nodes.new('ShaderNodeMath'); mu.operation = 'MULTIPLY'; pr = nt.nodes.new('ShaderNodeBsdfTransparent'); sm = nt.nodes.new('ShaderNodeMixShader'); out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
        nt.links.new(ge.outputs['Backfacing'], mu.inputs[0]); nt.links.new(lp.outputs['Is Camera Ray'], mu.inputs[1]); nt.links.new(mu.outputs[0], sm.inputs[0]); nt.links.new(p.outputs[0], sm.inputs[1]); nt.links.new(pr.outputs[0], sm.inputs[2]); nt.links.new(sm.outputs[0], out.inputs[0])

# moře, obloha, slunce
bpy.ops.mesh.primitive_plane_add(size=3000); more = bpy.context.object; mm = bpy.data.materials.new('more'); mm.use_nodes = True; nt = mm.node_tree
p = nt.nodes['Principled BSDF']; p.inputs['Base Color'].default_value = (.012, .06, .075, 1); p.inputs['Roughness'].default_value = .22
sum_ = nt.nodes.new('ShaderNodeTexNoise'); sum_.inputs['Scale'].default_value = .16; sum_.inputs['Detail'].default_value = 5; bu = nt.nodes.new('ShaderNodeBump'); bu.inputs['Strength'].default_value = .9; bu.inputs['Distance'].default_value = 1.4
tc = nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(tc.outputs['Object'], sum_.inputs['Vector']); nt.links.new(sum_.outputs[0], bu.inputs['Height']); nt.links.new(bu.outputs[0], p.inputs['Normal']); more.data.materials.append(mm)
w = bpy.data.worlds.new('obloha'); S.world = w; w.use_nodes = True; nt = w.node_tree; bg = nt.nodes['Background']; bg.inputs[1].default_value = .75
gr = nt.nodes.new('ShaderNodeTexGradient'); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Rotation'].default_value = (0, math.radians(90), 0); tc = nt.nodes.new('ShaderNodeTexCoord'); cr = nt.nodes.new('ShaderNodeValToRGB')
cr.color_ramp.elements[0].color = (.62, .66, .66, 1); cr.color_ramp.elements[1].color = (.13, .24, .36, 1); cr.color_ramp.elements[1].position = .7
sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(tc.outputs['Generated'], sep.inputs[0]); nt.links.new(sep.outputs[2], cr.inputs[0]); nt.links.new(cr.outputs[0], bg.inputs[0])
sl = bpy.data.lights.new('slunce', 'SUN'); sl.energy = 3.6; sl.color = (1, .92, .80); sl.angle = .02; so = bpy.data.objects.new('slunce', sl); S.collection.objects.link(so); so.rotation_euler = (-b2((.35, -.75, .55))).to_track_quat('Z', 'Y').to_euler()

S.render.engine = 'CYCLES'; S.cycles.device = 'CPU'; S.cycles.samples = int(volby['vzorku']); S.cycles.max_bounces = 4; S.render.threads_mode = 'FIXED'; S.render.threads = 1
S.cycles.use_denoising = True; S.render.use_persistent_data = True
sir = int(volby['sirka']); S.render.resolution_x, S.render.resolution_y = sir, sir * 2 // 3; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Medium High Contrast'; S.view_settings.exposure = .35
kam = bpy.data.cameras.new('kamera'); ko = bpy.data.objects.new('kamera', kam); S.collection.objects.link(ko); S.camera = ko; kam.clip_end = 5000
jm = os.path.splitext(os.path.basename(vstup))[0]
for n in vyber or ['bok', 'prid', 'zad', 'shora', 'paluba']:
    k, c, f = POHLEDY[n]; ko.location = b2(k); ko.rotation_euler = (b2(c) - b2(k)).to_track_quat('-Z', 'Y').to_euler(); kam.lens = f
    S.render.filepath = os.path.join(cil, f'{jm}-{n}.png'); bpy.ops.render.render(write_still=True); print('uloženo', S.render.filepath, flush=True)
