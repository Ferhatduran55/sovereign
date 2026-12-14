#!/usr/bin/env python3
"""
Real Earth as a Sovereign map: coastlines as polygons, provinces as cities.

The browser and Roblox builds both generate a *fictional* continent from noise. That is
the right choice for a game about invented realms and the wrong choice for one where the
map itself is meant to be recognisable, so this script replaces the generator's land
mask with actual Earth.

Where the data comes from. There is no network at build time here, so the coastline is a
hand-written approximation: each continent is a polygon of 20-60 points, traced from a
world map at roughly 5-degree resolution. It is not survey-grade and it is not meant to
be -- at 464 provinces the tile spacing is about 70 km, and a coastline that is correct
to ±100 km is correct to ±1.5 tiles. What it does give is a world whose *shape* a player
recognises: the Mediterranean is where it should be, Britain is an island, Africa is
below Europe, and the Caspian is inland.

Provinces are the 200-odd cities and regions a strategy game needs, each with a real
name and a real latitude/longitude. The generator puts a province where a province
belongs rather than scattering seeds by dart throw, which means "Egypt" is in Egypt.

Land mask. A point is land if it is inside any continent polygon and not inside any
inland-sea polygon (the Caspian, the Black Sea before the Bosporus test, etc.). The
heightfield samples that predicate on a grid, exactly as the procedural generator
sampled its noise, so every downstream consumer -- biome assignment, adjacency, the
renderer's tile size -- is unchanged.

Output: `src/data/earth.ts`, a generated TypeScript module. The script is the source of
truth; the module is committed so the build needs no Python.
"""

from __future__ import annotations

import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------------------
# Coastlines
# ---------------------------------------------------------------------------
#
# Each polygon is (lon, lat) in degrees. Rings are closed implicitly. Points are
# ordered so that the polygon is simple (no self-intersections); a self-intersecting
# ring would make the point-in-polygon test disagree with itself depending on winding,
# which is exactly the class of bug that produces a map with a hole in Spain.
#
# Resolution is deliberately coarse: a ring with 40 points costs 40 edge tests per
# sample, and the vectoriser does 257 x 257 of them.

CONTINENTS: dict[str, list[tuple[float, float]]] = {
    # Europe and Asia are one landmass; splitting them at the Urals would create a
    # seam that armies could not cross, which is a gameplay bug dressed as geography.
    "eurasia": [
        (-9.5, 43.0), (-9.0, 38.7), (-6.0, 36.0), (-1.5, 37.5), (3.0, 42.5),
        (7.5, 43.8), (12.5, 44.0), (16.0, 41.5), (18.5, 40.2), (21.0, 38.0),
        (23.0, 36.5), (26.0, 38.5), (27.0, 41.0), (29.0, 41.2), (33.0, 42.0),
        (36.5, 41.5), (40.0, 41.0), (41.5, 42.5), (46.0, 38.5), (49.0, 30.0),
        (56.0, 25.0), (57.5, 22.5), (60.0, 25.0), (66.0, 25.0), (70.0, 21.0),
        (72.5, 20.0), (73.0, 15.5), (77.0, 8.0), (80.0, 13.5), (85.0, 20.0),
        (90.0, 22.0), (95.0, 16.0), (98.5, 8.0), (103.5, 1.5), (104.5, 10.5),
        (108.5, 11.5), (109.0, 18.0), (112.0, 21.5), (117.0, 23.5), (121.5, 25.0),
        (122.0, 30.5), (120.5, 34.5), (122.0, 37.5), (121.0, 39.5), (124.5, 40.0),
        (128.0, 38.0), (129.5, 35.5), (126.5, 34.5), (122.0, 31.0),
        # Up the Chinese coast, then the Russian far east and the Arctic.
        (121.5, 40.8), (126.5, 41.5), (130.5, 42.5), (135.0, 48.0), (141.0, 53.0),
        (140.5, 60.0), (160.0, 62.0), (170.0, 66.0), (180.0, 68.5), (170.0, 70.5),
        (150.0, 72.5), (130.0, 73.5), (110.0, 76.0), (95.0, 78.0), (75.0, 73.0),
        (60.0, 70.5), (45.0, 68.0), (35.0, 70.0), (28.0, 71.0), (20.0, 70.0),
        (12.0, 65.0), (5.0, 62.0), (8.5, 58.0), (10.5, 57.5), (12.5, 55.5),
        (8.5, 54.5), (4.5, 52.5), (2.0, 51.0), (-1.5, 50.5), (-4.5, 48.5),
        (-1.5, 46.0), (-2.0, 43.5),
    ],
    # Africa, including the Sinai bridge to Asia. The bridge is a gameplay decision:
    # without it Egypt and the Levant cannot trade or invade, and the history the game
    # is about mostly happens across that seam.
    "africa": [
        (-17.0, 21.0), (-16.0, 12.0), (-13.0, 9.0), (-10.0, 6.0), (-4.0, 5.0),
        (2.0, 6.0), (6.0, 4.5), (9.5, 3.5), (9.0, -1.0), (12.0, -5.5), (13.5, -11.0),
        (11.5, -17.0), (14.5, -22.5), (17.0, -28.5), (19.5, -34.5), (24.0, -34.0),
        (28.0, -33.0), (32.5, -29.0), (35.0, -24.0), (40.0, -16.5), (41.0, -10.5),
        (40.0, -3.0), (42.5, 0.5), (45.5, 3.0), (51.0, 11.5), (44.0, 12.5),
        (43.0, 15.0), (39.0, 21.5), (35.0, 27.5), (34.5, 31.0), (34.0, 31.5),
        (32.0, 31.2), (29.0, 30.9), (25.0, 31.5), (20.0, 32.0), (15.0, 32.5),
        (10.0, 34.0), (5.0, 35.5), (0.0, 35.5), (-5.0, 35.5), (-9.5, 31.0),
        (-13.0, 27.5), (-16.5, 24.0),
    ],
    "north_america": [
        (-168.0, 65.5), (-165.0, 60.0), (-155.0, 58.0), (-145.0, 60.0),
        (-135.0, 57.5), (-128.0, 51.0), (-124.0, 45.0), (-122.0, 37.0),
        (-117.0, 32.5), (-114.0, 28.0), (-110.5, 24.0), (-105.0, 20.0),
        (-97.0, 16.0), (-92.0, 14.5), (-87.0, 13.0), (-83.0, 9.0), (-79.5, 9.0),
        (-77.5, 8.5), (-77.0, 12.0), (-83.0, 15.0), (-87.5, 21.5), (-90.5, 21.0),
        (-91.0, 18.5), (-94.5, 18.5), (-97.0, 21.5), (-97.5, 26.0), (-94.0, 29.5),
        (-89.0, 29.0), (-84.0, 30.0), (-82.5, 27.5), (-80.0, 25.5), (-81.0, 31.0),
        (-77.0, 34.5), (-75.0, 38.0), (-70.0, 41.5), (-67.0, 44.5), (-65.0, 47.5),
        (-60.0, 47.0), (-56.0, 50.0), (-58.0, 54.0), (-64.0, 58.0), (-68.0, 62.0),
        (-78.0, 62.5), (-80.0, 68.0), (-90.0, 70.0), (-105.0, 69.0), (-120.0, 70.5),
        (-135.0, 69.5), (-150.0, 70.5), (-160.0, 68.0),
    ],
    "south_america": [
        (-81.0, 8.0), (-77.0, 8.0), (-72.0, 11.5), (-66.0, 10.5), (-61.0, 10.0),
        (-57.0, 6.0), (-51.5, 4.0), (-49.0, 0.0), (-44.0, -2.5), (-38.5, -4.0),
        (-35.0, -8.0), (-38.5, -13.0), (-39.5, -18.0), (-42.0, -23.0), (-48.0, -26.0),
        (-53.0, -34.0), (-57.5, -38.5), (-62.0, -40.0), (-65.0, -45.0), (-68.5, -50.5),
        (-70.0, -55.0), (-74.5, -52.5), (-75.0, -45.0), (-73.5, -37.0), (-71.5, -30.0),
        (-70.5, -23.0), (-71.0, -18.0), (-76.5, -14.0), (-81.0, -6.0), (-80.0, 2.0),
        (-78.0, 6.0),
    ],
    "australia": [
        (113.5, -22.0), (114.5, -26.5), (115.0, -33.5), (119.5, -34.5),
        (126.0, -32.0), (132.0, -32.0), (138.0, -35.0), (141.0, -38.5),
        (146.5, -39.0), (150.5, -36.5), (153.5, -28.0), (153.0, -25.0),
        (149.0, -21.0), (146.0, -18.5), (142.5, -11.0), (141.5, -17.5),
        (137.0, -12.0), (132.0, -11.5), (129.0, -15.0), (125.0, -14.0),
        (122.5, -17.5), (117.0, -20.5),
    ],
    # Arabia. Separate from Eurasia because the eurasia ring cuts across the peninsula
    # from the Gulf to the Red Sea, which left Mecca and Sanaa as ocean and dropped five
    # provinces from the map. The two rings overlap at the Levant, and `is_land` is an
    # OR, so the overlap is harmless.
    "arabia": [
        (34.5, 31.5), (35.0, 29.5), (37.5, 27.0), (39.5, 21.5), (43.0, 12.5),
        (45.0, 12.5), (48.5, 14.0), (52.0, 16.0), (55.5, 18.0), (57.5, 20.0),
        (59.5, 22.5), (59.0, 25.5), (56.5, 27.0), (54.0, 27.5), (50.5, 29.5),
        (48.0, 30.0), (47.5, 30.5), (47.0, 31.5), (44.0, 33.0), (41.0, 34.0),
        (38.0, 33.5), (35.5, 32.5),
    ],
    "greenland": [
        (-55.0, 60.0), (-45.0, 60.0), (-40.0, 65.0), (-30.0, 68.0), (-22.0, 70.0),
        (-20.0, 76.0), (-30.0, 82.0), (-45.0, 83.0), (-60.0, 82.0), (-68.0, 78.0),
        (-73.0, 72.0), (-68.0, 66.0), (-60.0, 61.0),
    ],
    "madagascar": [
        (43.5, -12.5), (49.0, -13.0), (50.5, -16.0), (49.5, -21.0), (47.0, -25.0),
        (44.5, -25.0), (43.0, -21.5), (43.0, -17.0),
    ],
    "britain": [
        (-5.5, 50.0), (-3.0, 50.6), (1.5, 51.0), (1.5, 53.0), (-1.0, 55.0),
        (-2.0, 58.5), (-5.0, 58.5), (-6.0, 56.5), (-3.0, 54.0), (-4.5, 53.0),
        (-4.0, 51.5),
    ],
    "ireland": [
        (-10.5, 51.5), (-6.0, 52.0), (-6.0, 55.0), (-8.5, 55.3), (-10.2, 54.0),
    ],
    "japan": [
        (130.0, 31.5), (132.5, 35.0), (136.0, 37.0), (140.0, 41.5), (145.0, 44.0),
        (143.0, 45.5), (140.0, 42.0), (137.5, 37.0), (134.0, 33.5), (131.0, 30.5),
    ],
    "new_zealand": [
        (172.5, -34.5), (178.5, -37.5), (177.0, -41.5), (170.0, -45.5),
        (166.5, -46.5), (168.0, -43.0), (171.0, -39.0),
    ],
    "indonesia": [
        (95.0, 5.5), (100.0, 2.0), (106.0, -6.0), (114.0, -8.5), (110.0, 6.0),
        (118.0, 1.0), (125.0, 1.0), (120.0, -5.0), (113.0, -8.0), (105.0, -7.0),
        (98.0, 4.0),
    ],
    "philippines": [
        (120.0, 18.5), (124.5, 18.0), (126.5, 12.0), (125.5, 6.0), (121.0, 6.5),
        (120.0, 12.0), (119.5, 16.0),
    ],
    "iceland": [
        (-24.0, 63.5), (-18.0, 63.5), (-14.0, 65.0), (-15.0, 66.5), (-22.0, 66.5),
        (-24.5, 65.0),
    ],
    "sri_lanka": [
        (79.8, 6.0), (81.8, 7.0), (81.5, 9.5), (80.0, 9.7),
    ],
    # Anatolia, and the Levant coast. The eurasia ring runs from the Bosporus east along
    # 41 degrees north, which is correct for the Black Sea coast and wrong for the rest of
    # the peninsula: Konya, Tarsus and Antioch all fall south of it.
    "anatolia": [
        (26.0, 40.2), (29.5, 41.2), (33.0, 42.0), (36.5, 41.5), (40.5, 41.0),
        (43.5, 40.5), (44.5, 38.5), (42.0, 37.0), (38.0, 36.5), (36.2, 36.0),
        (35.0, 36.5), (32.5, 36.0), (30.0, 36.5), (27.5, 37.0), (26.0, 38.5),
        (26.5, 39.5),
    ],
    # Italy. The eurasia ring's southern edge cuts along the Alps at 44 degrees north,
    # which is right for the Po valley and leaves the entire peninsula -- Rome, Naples,
    # Sicily, Apulia -- as water. Every one of those provinces was being nudged north
    # into the Alps by `nearest_land`, which is why Rome appeared 160 km from Rome.
    # The Maghreb coast. The africa ring goes from the Gulf of Gabes east along 34
    # degrees north, which puts Carthage, Hadrumetum and Leptis Magna -- three of the
    # map's oldest provinces -- just offshore, where the seed search then pulled them
    # inland by up to four cells.
    "maghreb": [
        (9.0, 37.3), (11.0, 37.5), (11.2, 36.5), (10.5, 35.0), (11.2, 33.0),
        (13.2, 32.8), (15.5, 32.4), (19.0, 30.2), (20.0, 31.5), (18.5, 33.0),
        (15.0, 34.0), (12.0, 35.5), (11.0, 37.0), (9.5, 37.4),
    ],
    "italy": [
        (7.5, 43.8), (9.0, 44.3), (12.5, 44.5), (13.5, 45.6), (13.0, 44.0),
        (14.5, 42.5), (16.0, 41.9), (18.5, 40.2), (17.0, 40.0), (15.4, 40.0),
        (15.2, 38.5), (16.6, 38.5), (15.6, 36.7), (14.5, 36.7), (12.5, 37.5),
        (12.0, 39.0), (10.5, 40.5), (9.5, 41.5), (10.0, 43.0), (8.5, 44.0),
        (7.5, 43.9),
    ],
    "cuba": [
        (-85.0, 22.0), (-80.0, 23.0), (-74.5, 20.0), (-77.5, 19.8), (-82.5, 21.2),
    ],
}

# Inland seas: water inside a continent polygon. Without these the Caspian and the Black
# Sea are land, and a realm can march an army across the middle of a sea.
INLAND_SEAS: dict[str, list[tuple[float, float]]] = {
    "caspian": [
        (47.0, 36.5), (54.0, 37.0), (54.5, 41.0), (52.0, 45.5), (49.0, 46.5),
        (47.5, 44.5), (48.5, 40.0), (47.0, 38.0),
    ],
    "black_sea": [
        (28.0, 41.0), (41.5, 41.5), (41.0, 44.0), (36.5, 45.5), (31.0, 46.5),
        (28.0, 44.0), (28.5, 42.0),
    ],
    "aral": [
        (58.0, 44.0), (61.0, 44.5), (60.5, 46.5), (58.0, 46.0),
    ],
    "great_lakes": [
        (-93.0, 46.5), (-84.0, 46.5), (-81.0, 43.0), (-84.5, 41.5), (-88.0, 41.8),
        (-91.0, 43.5),
    ],
}

# ---------------------------------------------------------------------------
# Provinces
# ---------------------------------------------------------------------------
#
# (name, lon, lat, kind). Kinds follow the engine: "city" is a great city, "castle" a
# fortified regional centre, "village" a rural province.
#
# Coverage rule: every named place is a place a realm would want, and the set is dense
# where the game's default map is dense -- the Mediterranean and its hinterland -- so
# that a European start is a crowded board and a Siberian start is not. That asymmetry
# is history, not an oversight.

PROVINCES: list[tuple[str, float, float, str]] = [
    # ---- Europe: Iberia, Gaul, Britain ------------------------------------
    ("Londinium", -0.13, 51.51, "city"), ("Eboracum", -1.08, 53.96, "castle"),
    ("Glevum", -2.24, 51.87, "village"), ("Deva", -2.89, 53.19, "castle"),
    ("Eblana", -6.26, 53.35, "village"), ("Corcach", -8.47, 51.90, "village"),
    ("Lutetia", 2.35, 48.86, "city"), ("Lugdunum", 4.84, 45.76, "city"),
    ("Massilia", 5.37, 43.30, "city"), ("Burdigala", -0.58, 44.84, "castle"),
    ("Rotomagus", 1.10, 49.44, "castle"), ("Andecavis", -0.55, 47.47, "village"),
    ("Tolosa", 1.44, 43.60, "castle"), ("Gesocribate", -4.49, 48.39, "village"),
    ("Augustoritum", 1.26, 45.83, "village"),
    ("Olisipo", -9.14, 38.72, "city"), ("Gades", -6.29, 36.53, "castle"),
    ("Corduba", -4.78, 37.88, "city"), ("Carthago_Nova", -0.98, 37.60, "castle"),
    ("Carthago", 10.32, 36.85, "city"), ("Hadrumetum", 10.64, 35.83, "castle"),
    ("Caesarea", 2.19, 36.60, "castle"), ("Cirta", 6.61, 36.36, "village"),
    ("Sitifis", 5.41, 36.19, "village"), ("Tingis", -5.80, 35.78, "castle"),
    ("Volubilis", -5.55, 34.07, "village"),
    ("Toletum", -4.02, 39.86, "castle"), ("Emerita", -6.34, 38.92, "village"),
    ("Barcino", 2.17, 41.39, "city"), ("Caesaraugusta", -0.88, 41.65, "castle"),
    ("Tarraco", 1.25, 41.12, "village"), ("Valentia", -0.38, 39.47, "village"),
    ("Carthago_Spartaria", -0.98, 37.60, "village"), ("Hispalis", -5.98, 37.39, "city"),
    ("Legio", -5.57, 42.60, "village"), ("Asturica", -6.06, 42.46, "village"),
    # ---- Italy and the Alps ----------------------------------------------
    ("Roma", 12.50, 41.90, "city"), ("Neapolis", 14.25, 40.85, "city"),
    ("Mediolanum", 9.19, 45.46, "city"), ("Ravenna", 12.20, 44.42, "castle"),
    ("Venetiae", 12.33, 45.44, "city"), ("Florentia", 11.26, 43.77, "city"),
    ("Genuae", 8.93, 44.41, "castle"), ("Panormus", 13.36, 38.12, "castle"),
    ("Syracusae", 15.29, 37.08, "castle"), ("Caralis", 9.11, 39.22, "village"),
    ("Brundisium", 17.94, 40.63, "village"), ("Capua", 14.21, 41.08, "village"),
    ("Augusta_Taurinorum", 7.69, 45.07, "castle"), ("Verona", 10.99, 45.44, "castle"),
    ("Alpes", 7.00, 46.00, "village"),
    # ---- Central Europe, the Balkans, the Danube --------------------------
    ("Vindobona", 16.37, 48.21, "castle"), ("Carnuntum", 16.90, 48.11, "village"),
    ("Aquincum", 19.05, 47.50, "castle"), ("Sirmium", 19.61, 44.97, "castle"),
    ("Serdica", 23.32, 42.70, "castle"), ("Philippopolis", 24.75, 42.15, "village"),
    ("Constantinopolis", 28.98, 41.01, "city"), ("Hadrianopolis", 26.56, 41.68, "castle"),
    ("Thessalonica", 22.94, 40.64, "city"), ("Athenae", 23.73, 37.98, "city"),
    ("Patrae", 21.73, 38.25, "village"), ("Corinthus", 22.93, 37.94, "village"),
    ("Dyrrachium", 19.45, 41.32, "village"), ("Salona", 16.44, 43.52, "castle"),
    ("Naissus", 21.90, 43.32, "village"),
    ("Regensburg", 12.10, 49.02, "castle"), ("Augusta_Vindelicorum", 10.90, 48.37, "castle"),
    ("Mogontiacum", 8.27, 50.00, "castle"), ("Colonia", 6.96, 50.94, "city"),
    ("Treveri", 6.64, 49.75, "castle"), ("Argentoratum", 7.75, 48.58, "castle"),
    ("Vormatia", 8.36, 49.63, "village"), ("Noviomagus", 5.86, 51.84, "village"),
    ("Traiectum", 5.12, 52.09, "village"), ("Hammaburg", 9.99, 53.55, "castle"),
    ("Hafnia", 12.57, 55.68, "castle"), ("Ripae", 8.61, 55.47, "village"),
    ("Oslo", 10.75, 59.91, "village"), ("Uppsala", 17.64, 59.86, "castle"),
    ("Abo", 22.27, 60.45, "village"),
    ("Praha", 14.42, 50.08, "city"), ("Cracovia", 19.94, 50.06, "city"),
    ("Posnania", 16.93, 52.41, "village"), ("Gedanum", 18.65, 54.35, "castle"),
    ("Vilna", 25.28, 54.69, "village"), ("Riga", 24.10, 56.95, "castle"),
    ("Dorpat", 26.72, 58.38, "village"), ("Novgorod", 31.27, 58.52, "city"),
    ("Pscov", 28.33, 57.82, "castle"), ("Ladoga", 32.30, 60.00, "village"),
    # ---- The steppe, the Caucasus, Anatolia -------------------------------
    ("Kiovia", 30.52, 50.45, "city"), ("Pereiaslav", 31.45, 50.07, "village"),
    ("Chernigov", 31.29, 51.49, "village"), ("Halych", 24.71, 49.12, "castle"),
    ("Kaffa", 35.38, 45.03, "castle"), ("Tanais", 39.42, 47.27, "village"),
    ("Sarai", 46.00, 47.00, "city"), ("Itil", 48.04, 46.31, "village"),
    ("Bolghar", 49.06, 54.97, "village"), ("Kazan", 49.12, 55.79, "castle"),
    ("Tiflis", 44.79, 41.72, "city"), ("Dvin", 44.58, 40.02, "castle"),
    ("Ani", 43.57, 40.51, "village"), ("Bardaa", 47.13, 40.37, "village"),
    ("Derbent", 48.29, 42.06, "castle"),
    ("Trapezus", 39.72, 41.00, "castle"), ("Sinope", 35.15, 42.02, "castle"),
    ("Ancyra", 32.86, 39.93, "city"), ("Iconium", 32.49, 37.87, "city"),
    ("Caesarea_Cappadociae", 35.48, 38.73, "castle"),
    ("Tarsus", 34.90, 36.92, "castle"), ("Attalia", 30.70, 36.89, "village"),
    ("Smyrna", 27.14, 38.42, "city"), ("Ephesus", 27.34, 37.94, "castle"),
    ("Nicaea", 29.72, 40.43, "castle"), ("Nicomedia", 29.92, 40.77, "village"),
    ("Pergamum", 27.18, 39.12, "village"), ("Sardis", 28.04, 38.49, "village"),
    ("TreBizonD", 39.72, 41.00, "village"),
    # ---- The Levant, Mesopotamia, Persia, Arabia -------------------------
    ("Antiochia", 36.16, 36.20, "city"), ("Damasus", 36.29, 33.51, "city"),
    ("Hierosolyma", 35.21, 31.77, "city"), ("Tyrus", 35.19, 33.27, "castle"),
    ("Berytus", 35.50, 33.89, "village"), ("Gaza", 34.47, 31.50, "village"),
    ("Petra", 35.44, 30.33, "castle"), ("Bostra", 36.48, 32.52, "village"),
    ("Edessa", 38.79, 37.15, "castle"), ("Nisibis", 41.22, 37.07, "castle"),
    ("Ctesiphon", 44.58, 33.09, "city"), ("Babylon", 44.42, 32.54, "village"),
    ("Basra", 47.78, 30.51, "castle"), ("Kufa", 44.40, 32.03, "village"),
    ("Mosul", 43.13, 36.34, "village"), ("Merv", 62.19, 37.66, "city"),
    ("Nishapur", 58.80, 36.21, "castle"), ("Isfahan", 51.67, 32.65, "city"),
    ("Rey", 51.43, 35.59, "city"), ("Hamadan", 48.51, 34.80, "village"),
    ("Tabriz", 46.29, 38.08, "castle"), ("Shiraz", 52.53, 29.61, "castle"),
    ("Hormuz", 56.46, 27.10, "village"), ("Herat", 62.20, 34.35, "castle"),
    ("Balkh", 66.90, 36.76, "city"), ("Samarkand", 66.96, 39.63, "city"),
    ("Bukhara", 64.42, 39.77, "castle"), ("Khiva", 60.36, 41.38, "village"),
    ("Yathrib", 39.61, 24.47, "village"), ("Mecca", 39.83, 21.42, "city"),
    ("Sanaa", 44.21, 15.35, "castle"), ("Aden", 45.03, 12.79, "village"),
    ("Muscat", 58.41, 23.61, "village"), ("Hajar", 49.60, 25.40, "village"),
    # ---- India, Central Asia, Tibet --------------------------------------
    ("Taxila", 72.83, 33.75, "castle"), ("Pataliputra", 85.14, 25.61, "city"),
    ("Varanasi", 82.97, 25.32, "city"), ("Kannauj", 79.92, 27.05, "castle"),
    ("Ujjain", 75.79, 23.18, "city"), ("Mathura", 77.67, 27.49, "village"),
    ("Thanjavur", 79.13, 10.79, "castle"), ("Madurai", 78.12, 9.93, "village"),
    ("Calicut", 75.78, 11.25, "village"), ("Goa", 73.83, 15.50, "castle"),
    ("Lahore", 74.35, 31.55, "city"), ("Multan", 71.47, 30.20, "castle"),
    ("Delhi", 77.21, 28.61, "city"), ("Ajmer", 74.64, 26.45, "village"),
    ("Kathmandu", 85.32, 27.72, "village"), ("Lhasa", 91.11, 29.65, "city"),
    ("Dunhuang", 94.66, 40.14, "castle"), ("Kashgar", 75.99, 39.47, "city"),
    ("Khotan", 79.93, 37.10, "village"), ("Turfan", 89.19, 42.95, "castle"),
    ("Almaty", 76.89, 43.24, "village"), ("Otrar", 68.30, 42.85, "village"),
    # ---- China, Korea, Japan, Southeast Asia -----------------------------
    ("Chang'an", 108.94, 34.34, "city"), ("Luoyang", 112.45, 34.62, "city"),
    ("Kaifeng", 114.31, 34.80, "city"), ("Nanjing", 118.80, 32.06, "city"),
    ("Hangzhou", 120.16, 30.27, "city"), ("Guangzhou", 113.26, 23.13, "city"),
    ("Chengdu", 104.07, 30.57, "city"), ("Taiyuan", 112.55, 37.87, "castle"),
    ("Peking", 116.41, 39.90, "city"), ("Liaoyang", 123.17, 41.27, "castle"),
    ("Quanzhou", 118.59, 24.90, "castle"), ("Kunming", 102.83, 24.88, "village"),
    ("Hanoi", 105.85, 21.03, "city"), ("Hue", 107.58, 16.46, "castle"),
    ("Srivijaya", 104.75, -2.99, "city"), ("Majapahit", 112.37, -7.55, "city"),
    ("Aceh", 95.32, 5.55, "village"), ("Malacca", 102.25, 2.19, "castle"),
    ("Ayutthaya", 100.57, 14.35, "city"), ("Angkor", 103.87, 13.41, "city"),
    ("Pagan", 94.86, 21.17, "castle"), ("Pegu", 96.44, 17.33, "village"),
    ("Manila", 120.98, 14.60, "castle"), ("Cebu", 123.89, 10.32, "village"),
    ("Gyeongju", 129.22, 35.84, "castle"), ("Hanseong", 126.98, 37.57, "city"),
    ("Pyongyang", 125.75, 39.03, "castle"),
    ("Kyoto", 135.77, 35.01, "city"), ("Kamakura", 139.55, 35.32, "castle"),
    ("Osaka", 135.50, 34.69, "city"), ("Hakata", 130.40, 33.59, "village"),
    # ---- Africa ----------------------------------------------------------
    ("Alexandria", 29.92, 31.20, "city"), ("Memphis", 31.25, 29.85, "castle"),
    ("Thebae", 32.65, 25.70, "castle"), ("Syene", 32.90, 24.09, "village"),
    ("Cyrene", 21.86, 32.82, "castle"), ("Leptis_Magna", 14.29, 32.64, "village"),
    ("Garamantes", 13.00, 26.00, "village"), ("Aksum", 38.72, 14.12, "city"),
    ("Meroe", 33.75, 16.94, "castle"), ("Adulis", 39.47, 15.28, "village"),
    ("Timbuktu", -3.00, 16.77, "city"), ("Djenne", -4.55, 13.90, "castle"),
    ("Gao", -0.05, 16.27, "village"), ("Kumbi_Saleh", -7.80, 16.60, "village"),
    ("Awdaghust", -8.00, 18.00, "village"), ("Sijilmasa", -4.27, 31.28, "castle"),
    ("Marrakesh", -7.99, 31.63, "city"), ("Fes", -5.00, 34.03, "city"),
    ("Tlemcen", -1.31, 34.88, "castle"), ("Kairouan", 10.10, 35.68, "castle"),
    ("Tripoli", 13.19, 32.89, "castle"), ("Benghazi", 20.07, 32.12, "village"),
    ("Kanem", 15.00, 13.00, "village"), ("Bornu", 12.30, 12.00, "castle"),
    ("Kano", 8.52, 12.00, "castle"), ("Zaria", 7.72, 11.08, "village"),
    ("Ife", 4.55, 7.49, "city"), ("Benin", 5.60, 6.33, "castle"),
    ("Kongo", 14.24, -5.55, "city"), ("Luanda", 13.23, -8.84, "village"),
    ("Mbanza", 14.00, -6.00, "village"), ("Great_Zimbabwe", 30.93, -20.27, "city"),
    ("Sofala", 34.85, -20.15, "castle"), ("Kilwa", 39.51, -8.93, "city"),
    ("Mombasa", 39.66, -4.04, "castle"), ("Malindi", 40.10, -3.22, "village"),
    ("Mogadishu", 45.34, 2.03, "castle"), ("Berbera", 45.01, 10.44, "village"),
    ("Zeila", 43.47, 11.35, "village"), ("Massenya", 16.20, 11.50, "village"),
    ("Darfur", 24.00, 13.00, "village"),
    # ---- The Americas ----------------------------------------------------
    ("Tenochtitlan", -99.13, 19.43, "city"), ("Teotihuacan", -98.86, 19.69, "castle"),
    ("Tlaxcala", -98.24, 19.32, "village"), ("Tula", -99.34, 20.05, "village"),
    ("Monte_Alban", -96.77, 17.04, "castle"), ("Tikal", -89.62, 17.22, "city"),
    ("Calakmul", -89.81, 18.11, "castle"), ("Palenque", -92.05, 17.48, "village"),
    ("Copan", -89.15, 14.84, "village"), ("Chan_Chan", -79.07, -8.11, "city"),
    ("Cusco", -71.97, -13.53, "city"), ("Tiwanaku", -68.67, -16.55, "castle"),
    ("Quito", -78.51, -0.18, "castle"), ("Cajamarca", -78.51, -7.16, "village"),
    ("Bogota", -74.07, 4.71, "castle"), ("Tunja", -73.36, 5.54, "village"),
    ("Cartagena", -75.48, 10.39, "castle"), ("Panama", -79.52, 8.98, "village"),
    ("Cahokia", -90.06, 38.65, "city"), ("Moundville", -87.63, 33.00, "village"),
    ("Etowah", -84.90, 34.20, "village"), ("Hochelaga", -73.57, 45.50, "castle"),
    ("Quebec", -71.21, 46.81, "village"), ("Onondaga", -76.15, 43.00, "village"),
    ("Pamlico", -76.50, 35.50, "village"), ("Timucua", -81.50, 29.50, "village"),
    ("Apalachee", -84.10, 30.50, "village"),
    # ---- Modern era anchors ----------------------------------------------
    #
    # A campaign that starts in 1500 needs somewhere for its armies to march *to* when
    # the clock reaches 1800, and a player who picks 2000 should not find a world empty
    # of the cities they expect. These are the same provinces settled late rather than a
    # second set of places: the map is the map.
    ("Jamestown", -76.77, 37.21, "castle"), ("Boston", -71.06, 42.36, "city"),
    ("Nieuw_Amsterdam", -74.01, 40.71, "city"), ("Philadelphia", -75.17, 39.95, "city"),
    ("Charleston", -79.93, 32.78, "castle"), ("Savannah", -81.10, 32.08, "village"),
    ("New_Orleans", -90.07, 29.95, "castle"), ("St_Louis", -90.20, 38.63, "village"),
    ("Chicago", -87.63, 41.88, "city"), ("Detroit", -83.05, 42.33, "castle"),
    ("San_Agustin", -81.31, 29.89, "village"), ("Santa_Fe", -105.94, 35.69, "village"),
    ("San_Francisco", -122.42, 37.77, "castle"), ("Monterey", -121.89, 36.60, "village"),
    ("Ciudad_de_Mexico", -99.13, 19.43, "city"), ("Veracruz", -96.13, 19.17, "castle"),
    ("Lima", -77.04, -12.05, "city"), ("Buenos_Aires", -58.38, -34.60, "city"),
    ("Montevideo", -56.16, -34.90, "castle"), ("Rio_de_Janeiro", -43.17, -22.91, "city"),
    ("Salvador", -38.50, -12.97, "castle"), ("Recife", -34.88, -8.05, "village"),
    ("Sao_Paulo", -46.63, -23.55, "city"), ("Caracas", -66.90, 10.48, "castle"),
    ("Havana", -82.37, 23.13, "castle"), ("Santo_Domingo", -69.93, 18.47, "city"),
    ("Port_Royal", -76.84, 17.94, "village"),
    ("Manila_Bay", 120.98, 14.60, "village"), ("Batavia", 106.85, -6.21, "city"),
    ("Singapore", 103.82, 1.35, "castle"), ("Rangoon", 96.16, 16.80, "castle"),
    ("Bombay", 72.88, 19.08, "city"), ("Madras", 80.27, 13.08, "castle"),
    ("Calcutta", 88.36, 22.57, "city"), ("Karachi", 67.01, 24.86, "castle"),
    ("Aden_Colony", 45.03, 12.79, "village"),
    ("Sankt_Peterburg", 30.32, 59.94, "city"), ("Moskva", 37.62, 55.76, "city"),
    ("Kiev_Modern", 30.52, 50.45, "village"), ("Sevastopol", 33.53, 44.62, "castle"),
    ("Odessa", 30.73, 46.48, "castle"), ("Rostov", 39.70, 47.24, "village"),
    ("Tsaritsyn", 44.50, 48.71, "castle"), ("Orenburg", 55.10, 51.77, "village"),
    ("Omsk", 73.37, 54.99, "village"), ("Tomsk", 84.95, 56.50, "village"),
    ("Irkutsk", 104.28, 52.29, "castle"), ("Yakutsk", 129.73, 62.04, "village"),
    ("Vladivostok", 131.89, 43.12, "castle"), ("Harbin", 126.64, 45.76, "castle"),
    ("Shanghai", 121.47, 31.23, "city"), ("Tianjin", 117.20, 39.13, "city"),
    ("Wuhan", 114.31, 30.59, "city"), ("Chongqing", 106.55, 29.56, "city"),
    ("Xi_an", 108.94, 34.34, "village"), ("Hong_Kong", 114.17, 22.32, "castle"),
    ("Taipei", 121.56, 25.03, "castle"), ("Seoul", 126.98, 37.57, "city"),
    ("Tokyo", 139.69, 35.69, "city"), ("Yokohama", 139.64, 35.44, "castle"),
    ("Busan", 129.04, 35.18, "castle"),
    ("Sydney", 151.21, -33.87, "city"), ("Melbourne", 144.96, -37.81, "city"),
    ("Adelaide", 138.60, -34.93, "village"), ("Perth", 115.86, -31.95, "castle"),
    ("Brisbane", 153.03, -27.47, "castle"), ("Darwin", 130.84, -12.46, "village"),
    ("Auckland", 174.76, -36.85, "castle"), ("Wellington", 174.78, -41.29, "village"),
    ("Cape_Town", 18.42, -33.92, "city"), ("Durban", 31.02, -29.86, "castle"),
    ("Johannesburg", 28.05, -26.20, "city"), ("Pretoria", 28.19, -25.75, "castle"),
    ("Nairobi", 36.82, -1.29, "castle"), ("Addis_Ababa", 38.75, 9.02, "city"),
    ("Khartoum", 32.53, 15.59, "castle"), ("Cairo", 31.24, 30.04, "city"),
    ("Algiers", 3.06, 36.75, "city"), ("Tunis", 10.18, 36.81, "city"),
    ("Casablanca", -7.59, 33.57, "castle"), ("Dakar", -17.45, 14.69, "castle"),
    ("Lagos", 3.38, 6.52, "city"), ("Accra", -0.19, 5.60, "castle"),
    ("Abidjan", -4.01, 5.35, "village"), ("Kinshasa", 15.31, -4.32, "castle"),
    ("Luanda_Modern", 13.23, -8.84, "castle"), ("Dar_es_Salaam", 39.21, -6.79, "castle"),
    ("Antananarivo", 47.51, -18.88, "castle"),
    ("Baghdad", 44.36, 33.31, "city"), ("Tehran", 51.39, 35.69, "city"),
    ("Istanbul", 28.98, 41.01, "city"), ("Ankara", 32.86, 39.93, "city"),
    ("Jerusalem", 35.21, 31.77, "city"), ("Tel_Aviv", 34.78, 32.08, "castle"),
    ("Riyadh", 46.72, 24.71, "city"), ("Jeddah", 39.20, 21.49, "castle"),
    ("Kabul", 69.21, 34.53, "city"), ("Peshawar", 71.58, 34.02, "castle"),
    ("Islamabad", 73.05, 33.68, "village"), ("Amritsar", 74.87, 31.63, "village"),
    ("Hyderabad", 78.49, 17.39, "city"), ("Bangalore", 77.59, 12.97, "city"),
    ("Colombo", 79.86, 6.93, "castle"), ("Dhaka", 90.41, 23.81, "city"),
    ("Yangon", 96.16, 16.80, "village"), ("Bangkok", 100.50, 13.75, "city"),
    ("Saigon", 106.63, 10.82, "city"), ("Hue_Modern", 107.58, 16.46, "village"),
    ("Jakarta", 106.85, -6.21, "city"), ("Surabaya", 112.75, -7.25, "castle"),
    ("Kuala_Lumpur", 101.69, 3.14, "castle"), ("Manila_Modern", 120.98, 14.60, "city"),
    ("Berlin", 13.40, 52.52, "city"), ("Munich", 11.58, 48.14, "city"),
    ("Hamburg", 9.99, 53.55, "city"), ("Frankfurt", 8.68, 50.11, "city"),
    ("Vienna", 16.37, 48.21, "city"), ("Budapest", 19.04, 47.50, "city"),
    ("Warsaw", 21.01, 52.23, "city"), ("Krakow", 19.94, 50.06, "castle"),
    ("Prague", 14.42, 50.08, "city"), ("Danzig", 18.65, 54.35, "castle"),
    ("Koenigsberg", 20.51, 54.71, "castle"), ("Helsinki", 24.94, 60.17, "castle"),
    ("Stockholm", 18.07, 59.33, "city"), ("Copenhagen", 12.57, 55.68, "city"),
    ("Oslo_Modern", 10.75, 59.91, "castle"), ("Reykjavik", -21.94, 64.15, "village"),
    ("Amsterdam", 4.90, 52.37, "city"), ("Brussels", 4.35, 50.85, "city"),
    ("Paris", 2.35, 48.86, "city"), ("Lyon", 4.84, 45.76, "city"),
    ("Marseille", 5.37, 43.30, "city"), ("Bordeaux", -0.58, 44.84, "castle"),
    ("Madrid", -3.70, 40.42, "city"), ("Lisbon", -9.14, 38.72, "city"),
    ("Porto", -8.61, 41.15, "castle"), ("Barcelona", 2.17, 41.39, "city"),
    ("Seville", -5.98, 37.39, "city"), ("Valencia", -0.38, 39.47, "castle"),
    ("Malaga", -4.42, 36.72, "village"), ("Cordoba", -4.78, 37.88, "village"),
    ("Rome", 12.50, 41.90, "city"), ("Milan", 9.19, 45.46, "city"),
    ("Venice", 12.33, 45.44, "city"), ("Naples", 14.25, 40.85, "city"),
    ("Palermo", 13.36, 38.12, "castle"), ("Genoa", 8.93, 44.41, "castle"),
    ("Turin", 7.69, 45.07, "castle"), ("Florence", 11.26, 43.77, "city"),
    ("Athens", 23.73, 37.98, "city"), ("Thessaloniki", 22.94, 40.64, "city"),
    ("Belgrade", 20.46, 44.79, "city"), ("Sofia", 23.32, 42.70, "city"),
    ("Bucharest", 26.10, 44.43, "city"), ("Iasi", 27.60, 47.16, "village"),
    ("Kiev", 30.52, 50.45, "city"), ("Kharkov", 36.23, 49.99, "castle"),
    ("Minsk", 27.56, 53.90, "castle"), ("Smolensk", 32.05, 54.78, "castle"),
    ("Tver", 35.90, 56.86, "village"), ("Nizhny_Novgorod", 44.00, 56.33, "castle"),
    ("Perm", 56.25, 58.01, "village"), ("Yekaterinburg", 60.61, 56.84, "castle"),
    ("Chelyabinsk", 61.40, 55.16, "village"), ("Tyumen", 65.53, 57.15, "village"),
    ("Novosibirsk", 82.93, 55.03, "castle"), ("Krasnoyarsk", 92.87, 56.01, "village"),
    ("Yakutsk_2", 129.73, 62.04, "village"),
    ("Anchorage", -149.90, 61.22, "castle"), ("Vancouver", -123.12, 49.28, "city"),
    ("Seattle", -122.33, 47.61, "city"), ("Portland", -122.68, 45.52, "castle"),
    ("Los_Angeles", -118.24, 34.05, "city"), ("San_Diego", -117.16, 32.72, "castle"),
    ("Phoenix", -112.07, 33.45, "village"), ("Denver", -104.99, 39.74, "castle"),
    ("Salt_Lake", -111.89, 40.76, "village"), ("Kansas_City", -94.58, 39.10, "village"),
    ("Minneapolis", -93.27, 44.98, "village"), ("Toronto", -79.38, 43.65, "city"),
    ("Montreal", -73.57, 45.50, "city"), ("New_York", -74.01, 40.71, "city"),
    ("Washington", -77.04, 38.91, "city"), ("Atlanta", -84.39, 33.75, "castle"),
    ("Miami", -80.19, 25.76, "castle"), ("Dallas", -96.80, 32.78, "castle"),
    ("Houston", -95.37, 29.76, "castle"), ("Seattle_2", -122.33, 47.61, "village"),
    ("Bogota_Modern", -74.07, 4.71, "city"), ("Medellin", -75.56, 6.24, "village"),
    ("Santiago", -70.67, -33.45, "city"), ("Valparaiso", -71.62, -33.05, "village"),
    ("Asuncion", -57.58, -25.26, "castle"), ("La_Paz", -68.15, -16.50, "castle"),
    ("Guayaquil", -79.90, -2.19, "village"),
]


def point_in_polygon(x: float, y: float, poly: list[tuple[float, float]]) -> bool:
    """Even-odd ray cast. Returns True for a point strictly inside the ring."""
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y):
            t = (y - yi) / (yj - yi)
            if x < xi + t * (xj - xi):
                inside = not inside
        j = i
    return inside


def is_land(lon: float, lat: float) -> bool:
    for poly in INLAND_SEAS.values():
        if point_in_polygon(lon, lat, poly):
            return False
    for poly in CONTINENTS.values():
        if point_in_polygon(lon, lat, poly):
            return True
    return False


def nearest_land(lon: float, lat: float, limit: float = 6.0) -> tuple[float, float]:
    """
    Nudges a province onto land.

    A city sitting a degree offshore in the source list would be a province the land
    mask does not contain, and the generator drops those -- a named capital that simply
    does not exist. Rather than trusting the coordinates to be exact, spiral outward
    until land is found.
    """
    if is_land(lon, lat):
        return lon, lat
    step = 0.25
    for ring in range(1, int(limit / step) + 1):
        r = ring * step
        for k in range(8 * ring):
            a = (k / (8 * ring)) * math.tau
            lo = lon + math.cos(a) * r
            la = lat + math.sin(a) * r
            if is_land(lo, la):
                return lo, la
    return lon, lat


def project(lon: float, lat: float) -> tuple[float, float]:
    """
    Equirectangular projection into the engine's world units.

    The engine's world is `WORLD_SIZE` x `WORLD_SIZE` centred on the origin, with x east
    and z south. Equirectangular rather than Mercator because the map is a board seen
    from above and Mercator's polar inflation would put half the provinces in the top
    fifth of the board, where a camera cannot resolve them.

    Latitude runs north-up, longitude east-right, and Antarctica is cropped: a campaign
    that starts in 0 AD has nothing to do at the pole and the `WORLD_SIZE` budget is
    better spent where people are.
    """
    WORLD_SIZE = 1600
    LAT_MIN, LAT_MAX = -58.0, 82.0
    u = (lon + 180.0) / 360.0
    v = 1.0 - (lat - LAT_MIN) / (LAT_MAX - LAT_MIN)
    return u * WORLD_SIZE, v * WORLD_SIZE


def main() -> None:
    # Province coordinates are projected here; the TS side only consumes numbers.
    # Deduplicate: the list contains a few places twice (a classical and a modern name
    # for the same city), and a duplicate would be two provinces on one tile.
    seen: dict[tuple[int, int], str] = {}
    resolved: list[tuple[str, float, float, str]] = []
    kept = 0
    dropped = 0
    for name, lon, lat, kind in PROVINCES:
        lo, la = nearest_land(lon, lat)
        key = (round(lo * 100), round(la * 100))
        if key in seen:
            dropped += 1
            continue
        seen[key] = name
        resolved.append((name, lo, la, kind))
        kept += 1

    out = ROOT / "src" / "data" / "earth.ts"
    out.write_text(
        "/**\n"
        " * Real Earth as map data. GENERATED by `scripts/gen-earth.py` -- do not edit.\n"
        " *\n"
        " * Coastlines are coarse polygons (about 5-degree resolution) and provinces are\n"
        " * named cities at their real coordinates. `provinces` is the list the generator\n"
        " * builds the board from; `continents` and `seas` are the land mask.\n"
        " *\n"
        " * The polygons are hand-traced from a world map, not survey data. At the build's\n"
        " * tile spacing (about 70 km) a coastline correct to +/-100 km is correct to about\n"
        " * 1.5 tiles, which is finer than the board can show.\n"
        " */\n\n"
        "export interface EarthProvince {\n"
        "  readonly name: string;\n"
        "  readonly lon: number;\n"
        "  readonly lat: number;\n"
        "  readonly kind: \"city\" | \"castle\" | \"village\";\n"
        "}\n\n"
        "export const CONTINENTS: { [name: string]: ReadonlyArray<number> } = {\n"
        + "".join(
            f'  {name}: [{", ".join(f"{x:g}, {y:g}" for x, y in ring)}],\n'
            for name, ring in CONTINENTS.items()
        )
        + "};\n\n"
        "export const INLAND_SEAS: { [name: string]: ReadonlyArray<number> } = {\n"
        + "".join(
            f'  {name}: [{", ".join(f"{x:g}, {y:g}" for x, y in ring)}],\n'
            for name, ring in INLAND_SEAS.items()
        )
        + "};\n\n"
        # Generated from `resolved`, the same list the count came from -- not from
        # `PROVINCES`. The first version regenerated the coordinates here from the raw
        # list, so the module carried *raw* positions while `main` reported nudged ones,
        # and any province the generator had moved onto land appeared on the board at
        # its un-nudged spot. Rome came out at 13.7E 43.1N: 160 km east and 130 km north
        # of Rome.
        "/** Every province, as its real name and real coordinates. */\n"
        "export const EARTH_PROVINCES: ReadonlyArray<EarthProvince> = [\n"
        + "\n".join(
            f'  {{ name: "{name}", lon: {lo:.3f}, lat: {la:.3f}, kind: "{kind}" }},'
            for name, lo, la, kind in resolved
        )
        + "\n];\n",
        encoding="utf-8",
    )
    print(f"wrote {out} ({kept} provinces, {dropped} duplicates dropped)")


if __name__ == "__main__":
    main()
