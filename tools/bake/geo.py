"""Local metric frame shared with shared/geo.ts. x = east, n = north, metres from CENTER."""
import math, numpy as np
LAT0, LON0 = 43.6487, -79.3817  # King & Bay, Toronto
_p = math.radians(LAT0)
M_LAT = 111132.954 - 559.822 * math.cos(2 * _p) + 1.175 * math.cos(4 * _p)
M_LON = 111412.84 * math.cos(_p) - 93.5 * math.cos(3 * _p) + 0.118 * math.cos(5 * _p)
import os
# Areas share one frame (origin King & Bay) so live positions line up; each is baked into its own folder.
REGION = os.environ.get('REGION', 'toronto')
BOUNDS = {'toronto': (43.50, -79.86, 43.79, -79.26),    # Toronto, Mississauga, Brampton and Pearson
          'niagara': (43.04, -79.14, 43.275, -78.99)}   # Niagara Falls (both sides of the river) to Niagara-on-the-Lake
S, W, N, E = BOUNDS[REGION]
TILE = 1000
def fwd(lon, lat): return (np.asarray(lon) - LON0) * M_LON, (np.asarray(lat) - LAT0) * M_LAT
def inv(x, n): return np.asarray(x) / M_LON + LON0, np.asarray(n) / M_LAT + LAT0
def to_local(geom):
    import shapely
    return shapely.transform(geom, lambda c: np.column_stack(fwd(c[:, 0], c[:, 1])))
X0, N0 = (float(v) for v in fwd(W, S)); X1, N1 = (float(v) for v in fwd(E, N))
TX0, TY0, TX1, TY1 = math.floor(X0 / TILE), math.floor(N0 / TILE), math.floor(X1 / TILE), math.floor(N1 / TILE)
# global height grid: 32 cells per tile
CELL = TILE / 32
GX0, GN0 = TX0 * TILE, TY0 * TILE
GW, GH = (TX1 - TX0 + 1) * 32 + 1, (TY1 - TY0 + 1) * 32 + 1
