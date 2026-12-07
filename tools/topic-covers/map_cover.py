"""Accurate map cover (Turkey and its land neighbors) drawn from Natural Earth borders, in the covers' flat pastel style.

The image model cannot draw Turkey's outline correctly, so map covers are drawn from real data instead.
Run: python3 -I map_cover.py <ne_50m_admin_0_countries.geojson> <out.png>
"""
import json
import math
import sys

from PIL import Image, ImageDraw, ImageFilter

W, H, SS = 768, 480, 4  # output size, supersampling for smooth edges
LON0, LON1, LAT0, LAT1 = 19.0, 52.0, 29.0, 46.0  # view window

SEA = (205, 236, 246)
BG_LAND = (236, 240, 232)  # countries that are not neighbors
TURKEY = (239, 108, 94)
NEIGHBORS = {
    "GRC": (126, 182, 240), "BGR": (138, 214, 160), "GEO": (250, 206, 110), "ARM": (190, 160, 236),
    "AZE": (120, 210, 214), "IRN": (250, 176, 120), "IRQ": (176, 214, 120), "SYR": (244, 160, 196),
}


def project(lon, lat):
    # equirectangular with cos(mid-lat) scaling, fitted to the window
    k = math.cos(math.radians((LAT0 + LAT1) / 2))
    sx = W * SS / ((LON1 - LON0) * k)
    sy = H * SS / (LAT1 - LAT0)
    s = min(sx, sy)
    ox = (W * SS - (LON1 - LON0) * k * s) / 2
    oy = (H * SS - (LAT1 - LAT0) * s) / 2
    return ox + (lon - LON0) * k * s, oy + (LAT1 - lat) * s


def rings(geom):
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    for poly in polys:
        yield poly[0]  # outer ring; lakes are ignored at this scale


def main():
    src, out = sys.argv[1], sys.argv[2]
    feats = json.load(open(src))["features"]
    img = Image.new("RGB", (W * SS, H * SS), SEA)
    shadow = Image.new("L", img.size, 0)
    d, ds = ImageDraw.Draw(img), ImageDraw.Draw(shadow)

    def fill(code, color, outline):
        for f in feats:
            if f["properties"]["ADM0_A3"] != code:
                continue
            for r in rings(f["geometry"]):
                pts = [project(x, y) for x, y in r]
                if len(pts) > 2:
                    d.polygon(pts, fill=color, outline=outline, width=3 * SS // 2)

    for f in feats:  # background land
        for r in rings(f["geometry"]):
            pts = [project(x, y) for x, y in r]
            if len(pts) > 2:
                d.polygon(pts, fill=BG_LAND, outline=(255, 255, 255), width=SS)
    for f in feats:  # soft shadow under Turkey
        if f["properties"]["ADM0_A3"] == "TUR":
            for r in rings(f["geometry"]):
                ds.polygon([(x + 6 * SS, y + 8 * SS) for x, y in (project(a, b) for a, b in r)], fill=90)
    img.paste((150, 120, 110), mask=shadow.filter(ImageFilter.GaussianBlur(8 * SS)))
    for code, color in NEIGHBORS.items():
        fill(code, color, (255, 255, 255))
    fill("TUR", TURKEY, (255, 255, 255))
    img.resize((W, H), Image.LANCZOS).save(out)


if __name__ == "__main__":
    main()
