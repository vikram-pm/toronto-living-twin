"""Baked city tiles -> OpenUSD, for Blender, Omniverse or usdview.

  python tools/bake/to_usd.py web/public/city release/usd [radius_km]

Writes a small root stage that sublayers one file per kind, so each source can be swapped or overridden on its own:

  toronto.usda            root: defaultPrim /Toronto, Y-up, metres; sublayers the three below
  terrain.usdc            /Toronto/Terrain/g_<x>_<y>    ground, roads and plazas (vertex colours by surface)
  water.usdc              /Toronto/Water/w_<x>_<y>      lake and rivers at the lake's mean level (0 m)
  buildings.usdc          /Toronto/Buildings/b_<x>_<y>  buildings (vertex colours by facade style)

Frame: x east, y up, z south, metres from King & Bay (43.6487 N, 79.3817 W). Heights are above Lake Ontario's mean level.
radius_km keeps only tiles whose centre is within that distance of King & Bay (default: all).
"""
import sys, os, json, gzip, struct, math, numpy as np
from pxr import Usd, UsdGeom, UsdShade, Sdf, Gf, Vt

Q = 16.0

def _zz(z): return (z >> 1) ^ -(z & 1)
def read(path):
    """Decode an LBT2 tile (tools/bake/codec.py) to {name: ndarray}."""
    b = gzip.open(path).read()
    assert b[:4] == b'LBT2', path
    n = struct.unpack_from('<I', b, 4)[0]; h = json.loads(b[8:8 + n]); body = 8 + n; out = {}
    for k, (o, c, t, w) in h.pop('s').items():
        dt = np.dtype('<' + t); rows = c // w; raw = np.frombuffer(b, 'u1', offset=body + o)
        if dt.kind == 'i' and dt.itemsize == 2:
            cols = []
            for j in range(w):
                lo = raw[(2 * j) * rows:(2 * j + 1) * rows].astype('i8'); hi = raw[(2 * j + 1) * rows:(2 * j + 2) * rows].astype('i8')
                cols.append(np.cumsum(_zz(lo | (hi << 8))).astype('i8'))
            a = ((np.column_stack(cols) + 32768) % 65536 - 32768).astype('i2')
        elif dt == np.uint8:
            a = (np.cumsum(raw[:c].reshape(w, rows).T.astype('i8'), axis=0) % 256).astype('u1')
        else:
            sz = dt.itemsize; z = np.zeros(c, 'u8')
            for kk in range(sz): z |= raw[kk * c:(kk + 1) * c].astype('u8') << np.uint64(8 * kk)
            d = _zz(z.astype('i8')); v = np.cumsum(d)
            if sz == 2: v %= 65536
            a = v.astype(dt.newbyteorder('='))
            if w > 1: a = a.reshape(-1, w)
        out[k] = a if w > 1 or a.ndim == 1 else a.reshape(-1)
    return h, out

# surface and facade colours (linear-ish sRGB), close to the web viewer's palette
GROUND = {'land': (.72, .70, .64), 'park': (.45, .58, .36), 'wood': (.33, .46, .28), 'grass': (.52, .63, .40), 'pitch': (.42, .60, .35), 'beach': (.85, .79, .62),
          'residential': (.74, .71, .66), 'commercial': (.70, .68, .65), 'industrial': (.64, .62, .59), 'parking': (.55, .55, .55), 'plaza': (.80, .77, .71),
          'sidewalk': (.78, .76, .72), 'footpath': (.76, .72, .64), 'street': (.42, .42, .43), 'avenue': (.38, .38, .40), 'highway': (.34, .34, .36), 'service': (.50, .50, .50),
          'rail': (.45, .40, .36), 'runway': (.30, .30, .32), 'taxiway': (.36, .36, .38), 'apron': (.55, .55, .56), 'water': (.25, .45, .58), 'pier': (.60, .56, .50)}
FACADE = {'wood': (.80, .76, .68), 'brick': (.62, .38, .30), 'brownstone': (.48, .32, .26), 'stone': (.80, .76, .68), 'concrete': (.70, .69, .66),
          'glass': (.42, .52, .60), 'industrial': (.60, .58, .54), 'civic': (.82, .79, .72), 'structure': (.86, .86, .84), 'modern': (.76, .76, .74)}

def colours(idx, names, table, default):
    lut = np.array([table.get(n, default) for n in names] + [default] * (256 - len(names)), 'f4')
    return lut[idx]

def material(stage, path, rgb, rough=0.8, metal=0.0, opacity=1.0):
    m = UsdShade.Material.Define(stage, path); s = UsdShade.Shader.Define(stage, path + '/Surface'); s.CreateIdAttr('UsdPreviewSurface')
    s.CreateInput('diffuseColor', Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*rgb)); s.CreateInput('roughness', Sdf.ValueTypeNames.Float).Set(rough)
    s.CreateInput('metallic', Sdf.ValueTypeNames.Float).Set(metal)
    if opacity < 1: s.CreateInput('opacity', Sdf.ValueTypeNames.Float).Set(opacity)
    m.CreateSurfaceOutput().ConnectToSource(s.ConnectableAPI(), 'surface'); return m

def mesh(stage, path, p, idx, ox, on, col=None, lift=0.0, mat=None):
    pts = np.column_stack([p[:, 0] / Q + ox, p[:, 1] / Q + lift, p[:, 2] / Q - on]).astype('f4')
    tri = idx.reshape(-1, 3)
    m = UsdGeom.Mesh.Define(stage, path)
    m.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(pts))
    m.CreateFaceVertexCountsAttr(Vt.IntArray.FromNumpy(np.full(len(tri), 3, 'i4')))
    m.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(tri.reshape(-1).astype('i4')))
    m.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none); m.CreateOrientationAttr(UsdGeom.Tokens.rightHanded)
    lo, hi = pts.min(0), pts.max(0); m.CreateExtentAttr([Gf.Vec3f(*map(float, lo)), Gf.Vec3f(*map(float, hi))])
    if col is not None:
        pv = UsdGeom.PrimvarsAPI(m).CreatePrimvar('displayColor', Sdf.ValueTypeNames.Color3fArray, UsdGeom.Tokens.vertex); pv.Set(Vt.Vec3fArray.FromNumpy(col.astype('f4')))
    if mat is not None: UsdShade.MaterialBindingAPI.Apply(m.GetPrim()).Bind(mat)
    return m

def layer(out, name, kind, meta):
    st = Usd.Stage.CreateNew(os.path.join(out, name)); UsdGeom.SetStageUpAxis(st, UsdGeom.Tokens.y); UsdGeom.SetStageMetersPerUnit(st, 1.0)
    root = UsdGeom.Xform.Define(st, '/Toronto'); st.SetDefaultPrim(root.GetPrim())
    UsdGeom.Scope.Define(st, '/Toronto/' + kind); UsdGeom.Scope.Define(st, '/Toronto/Looks'); return st

def main():
    C, out = sys.argv[1], sys.argv[2]; rad = float(sys.argv[3]) * 1000 if len(sys.argv) > 3 else 1e9
    os.makedirs(out, exist_ok=True); meta = json.load(open(C + '/meta.json')); T = meta['tile']; mats, sty = meta['mats'], meta['styles']
    keep = lambda tx, ty: math.hypot(tx * T + T / 2, ty * T + T / 2) <= rad
    terr, wat, bld = layer(out, 'terrain.usdc', 'Terrain', meta), layer(out, 'water.usdc', 'Water', meta), layer(out, 'buildings.usdc', 'Buildings', meta)
    gm = material(terr, '/Toronto/Looks/Ground', (.72, .70, .64), 0.95); wm = material(wat, '/Toronto/Looks/Water', (.20, .40, .55), 0.08, 0.0, 0.9)
    bm = material(bld, '/Toronto/Looks/Facade', (.78, .75, .70), 0.7)
    n = {'g': 0, 'w': 0, 'b': 0}
    for tx, ty in meta['tiles']['g']:
        if not keep(tx, ty): continue
        _, s = read(f'{C}/g/{tx}_{ty}.bin.gz'); ox, on = tx * T + T / 2, ty * T + T / 2; nm = f'{tx}_{ty}'.replace('-', 'm')
        if 'bp' in s: mesh(terr, f'/Toronto/Terrain/g_{nm}', s['bp'], s['bi'], ox, on, colours(s['ba'][:, 0], mats, GROUND, GROUND['land']), 0, gm); n['g'] += 1
        if 'op' in s: mesh(terr, f'/Toronto/Terrain/roads_{nm}', s['op'], s['oi'], ox, on, colours(s['oa'][:, 0], mats, GROUND, GROUND['street']), 0.08, gm)
        if 'wp' in s: mesh(wat, f'/Toronto/Water/w_{nm}', s['wp'], s['wi'], ox, on, None, 0, wm); n['w'] += 1
    # Lake Ontario: the web viewer draws the lake in a shader, so here it is one plane at the lake's mean level (0 m); land sits above it.
    xs = [tx * T for tx, ty in meta['tiles']['g'] if keep(tx, ty)]; ys = [ty * T for tx, ty in meta['tiles']['g'] if keep(tx, ty)]
    if xs:
        x0, x1, n0, n1 = min(xs), max(xs) + T, min(ys), max(ys) + T
        lake = UsdGeom.Mesh.Define(wat, '/Toronto/Water/LakeOntario')
        lake.CreatePointsAttr([Gf.Vec3f(x0, 0, -n0), Gf.Vec3f(x1, 0, -n0), Gf.Vec3f(x1, 0, -n1), Gf.Vec3f(x0, 0, -n1)])
        lake.CreateFaceVertexCountsAttr([4]); lake.CreateFaceVertexIndicesAttr([0, 1, 2, 3]); lake.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
        lake.CreateExtentAttr([Gf.Vec3f(x0, 0, -n1), Gf.Vec3f(x1, 0, -n0)]); UsdShade.MaterialBindingAPI.Apply(lake.GetPrim()).Bind(wm)
        lake.GetPrim().SetDocumentation("Lake Ontario at its long-term mean, 74.75 m IGLD 1985. The live level (CHS station 13320) moves this plane by tens of centimetres.")
    for tx, ty in meta['tiles']['b']:
        if not keep(tx, ty): continue
        h, s = read(f'{C}/b/{tx}_{ty}.bin.gz'); ox, on = tx * T + T / 2, ty * T + T / 2; nm = f'{tx}_{ty}'.replace('-', 'm')
        if 'p' not in s: continue
        b = mesh(bld, f'/Toronto/Buildings/b_{nm}', s['p'], s['i'], ox, on, colours(s['a'][:, 0], sty, FACADE, FACADE['concrete']), 0, bm)
        names = [x for x in h.get('names', []) if x]
        if names: b.GetPrim().SetCustomDataByKey('buildingNames', Vt.StringArray(names[:500]))
        n['b'] += 1
    for st in (terr, wat, bld): st.GetRootLayer().Save()
    root = Usd.Stage.CreateNew(os.path.join(out, 'toronto.usda')); UsdGeom.SetStageUpAxis(root, UsdGeom.Tokens.y); UsdGeom.SetStageMetersPerUnit(root, 1.0)
    lay = root.GetRootLayer(); lay.subLayerPaths = ['./buildings.usdc', './water.usdc', './terrain.usdc']  # strongest first
    x = UsdGeom.Xform.Define(root, '/Toronto'); root.SetDefaultPrim(x.GetPrim()); Usd.ModelAPI(x.GetPrim()).SetKind('assembly')
    lay.documentation = (f"Living Toronto city, baked {meta.get('built')} (version {meta.get('v')}). x east, y up, z south, metres from King & Bay; "
                         "heights above Lake Ontario's mean level (74.75 m IGLD 1985). Sources: OpenStreetMap (ODbL), Overture Maps, Terrarium terrain tiles.")
    lay.Save(); print('usd', out, n)

if __name__ == '__main__': main()
