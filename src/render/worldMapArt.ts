import type { WorldMapData } from '@/core/gameplay';
import { tr } from '@/core/i18n';
import { safe } from '@/core/person';
import { clamp } from '@/core/rng';

export type LonLat = readonly [number, number];

export interface CivilizationMapRegionMeta {
  region: string;
  subtitle: string;
  /** Heartland civilization beacon coordinate in [lon, lat]. */
  beacon: LonLat;
  /** Label pill coordinate in [lon, lat] (may be offset slightly off-coast with a leader line). */
  label: LonLat;
  /** Whether to draw a subtle cartographic leader line from beacon to label. */
  leader?: boolean;
  /** Partition polygon in [lon, lat] clipped by real world landmasses. */
  zone: readonly LonLat[];
}

export const MAP_W = 960;
export const MAP_H = 470;

const LON_CENTER = 10;
const LON_SPAN = 175;
const V_MIN = -0.72;
const V_MAX = 0.91;

function latToV(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return 0.62 * (lat / 90) + 0.38 * Math.sin(rad);
}

/** Smooth Robinson / Winkel-Tripel-inspired pseudocylindrical projection onto [960 × 470]. */
export function projectLonLat(lon: number, lat: number): [number, number] {
  const cLat = clamp(lat, -58, 78);
  const rad = (cLat * Math.PI) / 180;
  const kx = 0.72 + 0.28 * Math.cos(rad * 1.12);
  const x = MAP_W * 0.5 + ((lon - LON_CENTER) / LON_SPAN) * 432 * kx;
  const v = latToV(cLat);
  const y = 26 + ((V_MAX - v) / (V_MAX - V_MIN)) * 418;
  return [x, y];
}

function ringToPath(coords: readonly LonLat[], close = true): string {
  if (!coords.length) return '';
  const pts = coords.map(([lon, lat]) => projectLonLat(lon, lat));
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    d += `L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
  }
  return close ? d + 'Z' : d;
}

/** Gentle quadratic midpoint smoothing for natural-looking illustrated coastlines. */
function smoothCoastPath(coords: readonly LonLat[]): string {
  if (coords.length < 3) return ringToPath(coords, true);
  const pts = coords.map(([lon, lat]) => projectLonLat(lon, lat));
  const n = pts.length;
  const mid = (a: [number, number], b: [number, number]): [number, number] => [
    (a[0] + b[0]) * 0.5,
    (a[1] + b[1]) * 0.5,
  ];
  const m0 = mid(pts[n - 1], pts[0]);
  let d = `M${m0[0].toFixed(1)} ${m0[1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const cur = pts[i];
    const nxt = pts[(i + 1) % n];
    const m = mid(cur, nxt);
    d += `Q${cur[0].toFixed(1)} ${cur[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
  }
  return d + 'Z';
}

/**
 * Refined world landmass polygons (inhabited continents + major archipelagos).
 * Expanded from EARTH_LAND with sharper peninsulas, seas, and iconic islands.
 */
const INHABITED_LANDMASSES: readonly (readonly LonLat[])[] = [
  // North & Central America
  [
    [-168, 66], [-156, 71], [-140, 70], [-125, 70], [-110, 68], [-94, 70], [-82, 68],
    [-79, 63], [-82, 56], [-78, 52], [-76, 59], [-65, 60], [-56, 53], [-61, 46], [-66, 45],
    [-70, 42], [-74, 40], [-76, 35], [-81, 31], [-80, 25], [-82, 26], [-84, 30], [-90, 29],
    [-97, 26], [-97, 20], [-91, 18], [-87, 21], [-88, 17], [-84, 15], [-83, 10], [-78, 8],
    [-80, 7], [-86, 11], [-92, 14], [-98, 16], [-105, 20], [-110, 24], [-113, 28],
    [-110, 23], [-115, 30], [-118, 34], [-123, 38], [-124, 46], [-126, 51], [-131, 55],
    [-140, 60], [-151, 60], [-161, 55], [-166, 61],
  ],
  // Baffin / Arctic Canada islands (kept gentle)
  [[-80, 72], [-68, 68], [-64, 63], [-72, 62], [-78, 66]],
  // Newfoundland
  [[-59, 48], [-55, 51], [-53, 47], [-58, 47]],
  // Cuba, Hispaniola & Puerto Rico
  [[-85, 22], [-79, 23], [-74, 20], [-78, 20], [-83, 22]],
  [[-74, 19], [-68.5, 18.5], [-71, 20]],
  // South America
  [
    [-78, 8], [-74, 11], [-68, 11], [-61, 10], [-51, 4], [-49, 0], [-41, -3], [-35, -6],
    [-35, -10], [-39, -15], [-41, -22], [-48, -26], [-53, -34], [-58, -38], [-64, -42],
    [-67, -50], [-69, -54], [-74, -52], [-75, -45], [-72, -35], [-71, -20], [-76, -14],
    [-81, -5], [-80, 1], [-77.5, 5],
  ],
  // Africa
  [
    [-17, 21], [-13, 28], [-9, 32], [-6, 35.8], [1, 36.2], [10, 37.2], [11.5, 33.5],
    [16, 31.5], [20, 32.5], [25, 31.6], [32.5, 31.3], [34.4, 28], [36, 24], [38.5, 18],
    [43, 12.4], [49, 11.8], [51.3, 11.4], [49, 5], [42, -1], [40, -6], [40.5, -14],
    [35, -21], [32.5, -27], [28, -33], [20, -34.8], [18, -33], [15, -26], [12, -16],
    [13, -7], [9.5, 0], [9.2, 4.4], [3, 6.2], [-3, 5.2], [-8, 4.5], [-13, 9], [-16.5, 13],
    [-17.4, 15],
  ],
  // Madagascar
  [[44, -16], [49.5, -13], [50.2, -16], [47.5, -25], [43.8, -24.2]],
  // Eurasia (refined Iberia, Italy, Greece, Scandinavia, Anatolia, Arabia, India, SE Asia, China, Korea, Siberia)
  [
    [-9.2, 37], [-9.4, 43], [-2, 43.4], [-4.5, 48], [1.5, 50.8], [5, 53], [8.5, 54],
    [8.6, 57], [11, 56], [12.5, 55.6], [10.5, 59], [5.4, 60.5], [8, 63.5], [15, 68.5],
    [25, 71], [31, 69.5], [40, 66.5], [44, 68], [58, 69], [68, 72.5], [86, 75.5],
    [104, 77], [118, 73.5], [138, 72.5], [160, 70], [177, 67], [178, 63], [165, 60],
    [161, 54], [156, 51], [155, 57], [142, 59], [138, 53], [141, 47], [134, 43],
    [129, 39], [129.3, 35.2], [126.4, 34.5], [126, 38], [122.5, 40], [119, 39],
    [122.5, 37], [120, 35], [122, 31], [121, 27], [118, 24], [114, 22.3], [108.5, 21.4],
    [106, 20], [109, 16], [109.3, 12], [105, 9], [103, 11.5], [100.5, 13.5], [99.5, 9],
    [102.5, 2.5], [103.8, 1.4], [101.2, 4], [99.2, 8.5], [98, 13], [96.5, 16.5],
    [94.2, 16.5], [92.2, 21.5], [89, 22], [86.5, 20.5], [80.3, 13.5], [77.6, 8.1],
    [74.5, 13.5], [72.8, 19.5], [72, 22], [69, 22.5], [66.8, 25], [61, 25.2],
    [56.5, 26.8], [52, 28], [48.5, 30], [50.5, 26.5], [55.5, 25.4], [59.5, 22.4],
    [56, 18.5], [51, 15.5], [44.2, 12.8], [43.3, 13.2], [41.5, 17.5], [38.5, 22.5],
    [35, 28], [34.5, 31.5], [36, 36.2], [32, 36.6], [27, 37.2], [26.3, 40.1],
    [29, 41.1], [27.5, 41.2], [24, 40.5], [22.8, 37], [21.3, 38], [19.4, 41.5],
    [14, 45.4], [13.5, 44], [17.8, 40.5], [16, 38], [13.5, 40.8], [10.3, 43.8],
    [7.5, 43.8], [3.5, 43.2], [0, 39], [-5.4, 36],
  ],
  // Great Britain, Ireland & Iceland
  [[-5.5, 50.2], [1.4, 51.2], [1.5, 52.8], [-1, 55.2], [-2.2, 57.6], [-5.2, 58.4], [-5.8, 55.5], [-3.3, 53.3], [-5, 51.8]],
  [[-10.2, 51.8], [-6.2, 52.2], [-6, 55.2], [-9.8, 54.4]],
  [[-24, 65], [-14.5, 66.2], [-14, 64.2], [-22.5, 63.6]],
  // Sicily, Sardinia & Crete
  [[12.5, 37.9], [15.6, 38.2], [15.1, 36.7]],
  [[8.3, 41.1], [9.8, 41], [9.5, 39], [8.4, 39.2]],
  [[23.6, 35.4], [26.2, 35.2], [24.8, 34.9]],
  // Sri Lanka
  [[79.9, 9.6], [81.8, 7.3], [80.6, 6], [79.8, 7.6]],
  // Taiwan & Hainan
  [[120.2, 22.6], [121.6, 25.1], [121.9, 24.4], [120.8, 22]],
  [[108.7, 19.3], [110.8, 20], [110.4, 18.4], [108.9, 18.6]],
  // Japan (Kyushu, Honshu, Hokkaido)
  [[130, 31.3], [131.6, 33.4], [130.5, 33.6], [129.6, 32.2]],
  [[131.5, 34], [135.8, 34.2], [140.4, 35.7], [141.6, 40.5], [140.1, 41.2], [139.2, 37.8], [136.5, 36.5], [132.5, 35]],
  [[140.5, 42.2], [144.8, 44], [145.4, 43.1], [141.5, 41.8]],
  // Philippines (Luzon + Mindanao)
  [[120, 18.3], [122.4, 18.2], [122.8, 14.5], [121.2, 13.6], [119.9, 15.8]],
  [[123.5, 8.6], [126.4, 9.4], [126.2, 6.2], [124.2, 6.4]],
  // Sumatra, Java, Borneo, Sulawesi
  [[95.3, 5.5], [99.8, 2.5], [104.5, -2], [105.8, -5.8], [103.5, -5.2], [99.5, -0.5], [96.4, 3.2]],
  [[105.8, -6.2], [114.2, -7.7], [114.4, -8.5], [106.4, -7.2]],
  [[109.2, 1.5], [117.6, 6.8], [118.9, 1.5], [116.2, -3.8], [111.5, -3.2], [109.5, -1]],
  [[119, -5], [120.5, -1], [124.6, 1.4], [123.2, -1], [122.2, -4.8], [120.2, -5.4]],
  // New Guinea
  [[131.2, -1.2], [136.5, -2.5], [142, -3], [150.2, -10.2], [146.5, -9.8], [141.2, -8.5], [136.5, -5.5], [132.5, -3.6]],
  // Australia & Tasmania
  [
    [114, -22], [122, -17.5], [129, -14], [135.8, -12], [136.8, -16], [141.5, -16.5],
    [142.6, -11], [146.2, -18.5], [153.2, -26.5], [151.4, -34], [147, -38.4],
    [141, -38], [136.5, -35], [131, -32], [123, -34], [115.2, -34.2], [113.8, -27],
  ],
  [[144.8, -40.8], [148.2, -41], [147.2, -43.4], [145.3, -42.8]],
  // New Zealand (North + South Island)
  [[173.2, -35], [178.4, -37.8], [175.4, -41.4], [174, -39.4]],
  [[173.4, -41.2], [170.5, -45.8], [166.8, -46.1], [169.5, -43.2]],
];

/** Decorative polar landmass (Greenland) shown in subtle Arctic vellum outside the 10 active zones. */
const POLAR_GREENLAND: readonly LonLat[] = [
  [-54, 60], [-44, 60], [-36, 65], [-22, 70], [-20, 77], [-40, 78], [-64, 77], [-58, 70],
];

/** Stylized Polynesian / Pacific archipelago dots inside Oceania so the Pacific feels populated. */
const PACIFIC_ATOLLS: readonly LonLat[] = [
  [167, -16], [178, -18], [-172, -14], [-150, -17], [158, 7], [166, -21], [-156, 20],
];

export const CIVILIZATION_REGIONS: readonly CivilizationMapRegionMeta[] = [
  {
    region: '美洲',
    subtitle: '密西西比、中美洲与安第斯山地',
    beacon: [-97, 23],
    label: [-101, 39],
    leader: true,
    zone: [[-180, 78], [-28, 78], [-28, -58], [-180, -58]],
  },
  {
    region: '欧洲',
    subtitle: '地中海北岸、西欧与北欧大陆',
    beacon: [14, 48],
    label: [18, 57],
    leader: false,
    zone: [
      [-28, 35.5], [-6, 35.8], [0, 36.8], [11, 37.5], [18, 35.2], [26, 35.5],
      [27.5, 40.5], [29, 41.2], [38, 43.5], [48, 44], [62, 46], [75, 42],
      [86, 49], [96, 53], [106, 60], [118, 78], [-28, 78],
    ],
  },
  {
    region: '北非',
    subtitle: '尼罗河谷、撒哈拉与马格里布',
    beacon: [29, 27],
    label: [12, 25],
    leader: true,
    zone: [
      [-28, 35.5], [-6, 35.8], [0, 36.8], [11, 37.5], [18, 35.2], [26, 35.5],
      [34.5, 31.8], [34.8, 28], [39, 17.5], [32, 16], [22, 15.5], [10, 15.5],
      [-18, 16.5], [-28, 16.5],
    ],
  },
  {
    region: '西非',
    subtitle: '尼日尔河流域与几内亚湾沿岸',
    beacon: [3, 9],
    label: [-16, -3],
    leader: true,
    zone: [
      [-28, 16.5], [-18, 16.5], [10, 15.5], [22, 15.5], [22, 4], [19, -5],
      [18, -15], [10, -20], [-28, -20],
    ],
  },
  {
    region: '东非',
    subtitle: '东非高原、大湖区与南部非洲',
    beacon: [36, -5],
    label: [49, -28],
    leader: true,
    zone: [
      [22, 15.5], [32, 16], [39, 17.5], [43.3, 12.6], [55, 13], [58, -58],
      [10, -58], [10, -20], [18, -15], [19, -5], [22, 4],
    ],
  },
  {
    region: '西亚',
    subtitle: '两河流域、安纳托利亚与伊朗高原',
    beacon: [45, 32],
    label: [50, 22],
    leader: true,
    zone: [
      [43.3, 12.6], [39, 17.5], [34.8, 28], [34.5, 31.8], [26, 35.5], [27.5, 40.5],
      [29, 41.2], [38, 43.5], [48, 44], [62, 46], [75, 42],
      [75, 40], [70, 35], [65, 29], [62, 24], [60, 12],
    ],
  },
  {
    region: '南亚',
    subtitle: '印度河、恒河平原与德干高原',
    beacon: [79, 21],
    label: [74, 2],
    leader: true,
    zone: [
      [60, 12], [62, 24], [65, 29], [70, 35], [75, 40], [80, 33], [88, 28],
      [94, 28], [92, 21], [90, 12], [86, 2], [60, 2],
    ],
  },
  {
    region: '东亚',
    subtitle: '黄河长江、朝鲜半岛与东瀛列岛',
    beacon: [113, 34],
    label: [118, 44],
    leader: false,
    zone: [
      [118, 78], [106, 60], [96, 53], [86, 49], [75, 42], [75, 40],
      [80, 33], [88, 28], [94, 28], [98, 24], [103, 22.5], [108.5, 21.5],
      [115, 20.5], [123, 21], [180, 21], [180, 78],
    ],
  },
  {
    region: '东南亚',
    subtitle: '中南半岛与南洋群岛',
    beacon: [106, 11],
    label: [122, 6],
    leader: true,
    zone: [
      [86, 2], [90, 12], [92, 21], [94, 28], [98, 24], [103, 22.5], [108.5, 21.5],
      [115, 20.5], [123, 21], [132, 21], [130, 5], [129, -4], [126, -10], [95, -10],
    ],
  },
  {
    region: '大洋洲',
    subtitle: '澳洲大陆、新西兰与波利尼西亚',
    beacon: [137, -25],
    label: [136, -42],
    leader: true,
    zone: [
      [126, -10], [129, -4], [130, 5], [132, 21], [180, 21], [180, -58],
      [108, -58], [108, -10],
    ],
  },
];

const REGION_BY_NAME = new Map(CIVILIZATION_REGIONS.map((r) => [r.region, r]));

export function getRegionMeta(region: string): CivilizationMapRegionMeta | undefined {
  return REGION_BY_NAME.get(region);
}

/** Shared internal civilization borders drawn delicately over land (clipped to real landmasses). */
const INTERNAL_LAND_BORDERS: readonly (readonly LonLat[])[] = [
  // Europe | West Asia (Bosporus -> Caucasus -> Caspian -> Kazakh Steppe)
  [[29, 41.2], [38, 43.5], [48, 44], [62, 46], [75, 42]],
  // Europe | East Asia (Altai -> Baikal -> Arctic)
  [[75, 42], [86, 49], [96, 53], [106, 60], [118, 76]],
  // West Asia | South Asia (Pamir -> Makran)
  [[75, 40], [70, 35], [65, 29], [62, 24]],
  // South Asia | East Asia (Himalayas)
  [[75, 40], [80, 33], [88, 28], [94, 28]],
  // South Asia | Southeast Asia
  [[94, 28], [92, 21]],
  // East Asia | Southeast Asia
  [[94, 28], [98, 24], [103, 22.5], [108.5, 21.5]],
  // North Africa | West & East Africa (Sahel belt)
  [[-18, 16.5], [10, 15.5], [22, 15.5], [32, 16], [39, 17.5]],
  // West Africa | East Africa (Congo-Rift)
  [[22, 15.5], [22, 4], [19, -5], [18, -15], [12, -19]],
];

/** Historic overland & maritime civilization routes connecting neighboring regions. */
const CIVILIZATION_ROUTES: ReadonlyArray<{
  from: string;
  to: string;
  pts: readonly LonLat[];
  maritime?: boolean;
}> = [
  // Silk Road (East Asia <-> West Asia <-> Europe)
  { from: '东亚', to: '西亚', pts: [[113, 34], [94, 40], [70, 39], [45, 32]] },
  { from: '西亚', to: '欧洲', pts: [[45, 32], [31, 39], [14, 48]] },
  // Mediterranean & Trans-Saharan
  { from: '欧洲', to: '北非', pts: [[14, 48], [21, 36], [29, 27]], maritime: true },
  { from: '北非', to: '西非', pts: [[29, 27], [14, 19], [3, 9]] },
  { from: '北非', to: '西亚', pts: [[29, 27], [37, 31], [45, 32]] },
  // Maritime Spice & Swahili Route
  { from: '东亚', to: '东南亚', pts: [[113, 34], [115, 21], [106, 11]], maritime: true },
  { from: '东南亚', to: '南亚', pts: [[106, 11], [94, 7], [79, 21]], maritime: true },
  { from: '南亚', to: '西亚', pts: [[79, 21], [63, 18], [45, 32]], maritime: true },
  { from: '南亚', to: '东非', pts: [[79, 21], [61, 6], [36, -5]], maritime: true },
  { from: '东非', to: '西非', pts: [[36, -5], [18, 2], [3, 9]] },
  // Austronesian & Atlantic Voyages
  { from: '东南亚', to: '大洋洲', pts: [[106, 11], [126, -6], [137, -25]], maritime: true },
  { from: '欧洲', to: '美洲', pts: [[14, 48], [-38, 36], [-97, 23]], maritime: true },
];

/** Mountain range chevron anchors [lon, lat] for subtle hand-drawn atlas relief. */
const MOUNTAIN_PEAKS: readonly LonLat[] = [
  // Rockies
  [-116, 51], [-112, 46], [-108, 41], [-106, 36],
  // Andes
  [-74, -6], [-71, -15], [-68, -24], [-70, -34], [-72, -43],
  // Alps & Carpathians
  [7, 46.5], [11, 47], [15, 47.2], [23, 46],
  // Caucasus & Zagros
  [44, 42.5], [48, 34], [52, 31],
  // Himalayas & Tibetan Rim
  [76, 35], [81, 31], [86, 29], [91, 29], [96, 31],
  // Ethiopian & East African Highlands
  [38, 10], [37, 2],
  // Great Dividing Range
  [149, -29], [148, -35],
];

/** Subtle stylized major river threads for cartographic depth. */
const MAJOR_RIVERS: readonly (readonly LonLat[])[] = [
  // Nile
  [[31, 31], [32.5, 25], [32.5, 16], [33, 6]],
  // Amazon
  [[-74, -4], [-64, -3], [-52, 0]],
  // Mississippi
  [[-92, 45], [-90, 37], [-90, 30]],
  // Yellow & Yangtze
  [[98, 35], [108, 38], [116, 37]],
  [[99, 30], [108, 30.5], [118, 31.5]],
  // Ganges
  [[78, 30], [83, 25.5], [89, 23]],
];

/** Decorative engraved ocean wave crests in open seas. */
const OCEAN_WAVES: readonly LonLat[] = [
  [-142, 16], [-134, -18], [-44, 24], [-22, -26], [68, -22], [156, 30], [164, -10],
];

/** Subtle ocean typography labels placed cleanly away from the Equator & pins. */
const OCEAN_LABELS: ReadonlyArray<{ text: string; pos: LonLat }> = [
  { text: '太平洋', pos: [-138, -14] },
  { text: '大西洋', pos: [-34, 15] },
  { text: '印度洋', pos: [76, -21] },
];

/** Delicate 10-12px engraved cultural landmark motifs anchored on iconic heartlands. */
const CULTURAL_LANDMARKS: ReadonlyArray<{ pos: LonLat; svg: string }> = [
  // Giza Pyramids (North Africa)
  { pos: [28, 29.5], svg: '<path d="M-7 3 L-2 -4 L3 3 Z M0 3 L4 -2.2 L8 3 Z"/>' },
  // Parthenon / Classical pediment (Europe)
  { pos: [21, 41], svg: '<path d="M-6 -1 L0 -4.8 L6 -1 Z M-4.5 -1 V3.5 M0 -1 V3.5 M4.5 -1 V3.5 M-6 3.5 H6"/>' },
  // East Asian Pagoda eave (East Asia)
  { pos: [115, 30], svg: '<path d="M-6 0 Q0 -2.5 6 0 M-4.5 -3 Q0 -5 4.5 -3 M0 -6.5 V-5 M-3.5 0 V3.5 H3.5 V0"/>' },
  // South Asian Dome / Stupa (South Asia)
  { pos: [78, 25], svg: '<path d="M-4.5 3.5 V0 Q0 -5.5 4.5 0 V3.5 Z M0 -5.5 V-3.8 M-6.5 3.5 H6.5"/>' },
  // Mesoamerican Step Pyramid (Americas)
  { pos: [-92, 18], svg: '<path d="M-6.5 3.5 H6.5 M-5.5 3.5 V1 H5.5 V3.5 M-3.8 1 V-1.4 H3.8 V1 M-2 -1.4 V-3.4 H2 V-1.4"/>' },
  // West Asian Arch / Ziggurat (West Asia)
  { pos: [47, 34], svg: '<path d="M-5.5 3.5 V-1.5 H5.5 V3.5 M-2 3.5 V0.5 Q0 -1.5 2 0.5 V3.5 M-4 -1.5 V-3.5 H4 V-1.5"/>' },
];

let mapIdSeq = 0;

function heatGradId(prefix: string, heat: number): string {
  if (heat <= 0) return `url(#${prefix}H0)`;
  if (heat < 0.28) return `url(#${prefix}H1)`;
  if (heat < 0.55) return `url(#${prefix}H2)`;
  if (heat < 0.8) return `url(#${prefix}H3)`;
  return `url(#${prefix}H4)`;
}

export function heatSwatchColor(heat: number): string {
  if (heat <= 0) return '#e5dac3';
  if (heat < 0.28) return '#9cdcc5';
  if (heat < 0.55) return '#58c994';
  if (heat < 0.8) return '#f8c94b';
  return '#f5893a';
}

function buildGraticule(): string {
  const lines: string[] = [];
  // Parallels
  for (const lat of [60, 30, 0, -30]) {
    const pts: LonLat[] = [];
    for (let lon = -165; lon <= 180; lon += 15) pts.push([lon, lat]);
    const isEq = lat === 0;
    lines.push(
      `<path d="${ringToPath(pts, false)}" class="${isEq ? 'wmap-equator' : 'wmap-grat'}"/>`,
    );
  }
  // Meridians
  for (const lon of [-120, -60, 0, 60, 120]) {
    const pts: LonLat[] = [];
    for (let lat = -54; lat <= 74; lat += 8) pts.push([lon, lat]);
    lines.push(`<path d="${ringToPath(pts, false)}" class="wmap-grat"/>`);
  }
  return lines.join('');
}

function buildRoutePath(pts: readonly LonLat[]): string {
  if (pts.length === 3) {
    const [x0, y0] = projectLonLat(pts[0][0], pts[0][1]);
    const [x1, y1] = projectLonLat(pts[1][0], pts[1][1]);
    const [x2, y2] = projectLonLat(pts[2][0], pts[2][1]);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} Q${x1.toFixed(1)} ${y1.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  if (pts.length === 4) {
    const [x0, y0] = projectLonLat(pts[0][0], pts[0][1]);
    const [x1, y1] = projectLonLat(pts[1][0], pts[1][1]);
    const [x2, y2] = projectLonLat(pts[2][0], pts[2][1]);
    const [x3, y3] = projectLonLat(pts[3][0], pts[3][1]);
    return `M${x0.toFixed(1)} ${y0.toFixed(1)} C${x1.toFixed(1)} ${y1.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} ${x3.toFixed(1)} ${y3.toFixed(1)}`;
  }
  return ringToPath(pts, false);
}

let cachedLandUnionPath: string | null = null;
let cachedGreenlandPath: string | null = null;
let cachedGraticuleHtml: string | null = null;
let cachedTerrainHtml: string | null = null;
let cachedBordersHtml: string | null = null;
let cachedOceanDecoHtml: string | null = null;

function ensureStaticGeometry(): void {
  if (cachedLandUnionPath !== null) return;
  cachedLandUnionPath = INHABITED_LANDMASSES.map(smoothCoastPath).join(' ');
  cachedGreenlandPath = smoothCoastPath(POLAR_GREENLAND);
  cachedGraticuleHtml = buildGraticule();

  const mtns = MOUNTAIN_PEAKS.map(([lon, lat]) => {
    const [x, y] = projectLonLat(lon, lat);
    return `M${(x - 4.2).toFixed(1)} ${(y + 2.5).toFixed(1)} L${x.toFixed(1)} ${(y - 2.6).toFixed(1)} L${(x + 4.2).toFixed(1)} ${(y + 2.5).toFixed(1)}`;
  }).join(' ');
  const rivers = MAJOR_RIVERS.map((r) => ringToPath(r, false)).join(' ');
  const landmarks = CULTURAL_LANDMARKS.map(({ pos, svg }) => {
    const [x, y] = projectLonLat(pos[0], pos[1]);
    return `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)})">${svg}</g>`;
  }).join('');
  cachedTerrainHtml = `<path class="wmap-rivers" d="${rivers}"/><path class="wmap-mtns" d="${mtns}"/><g class="wmap-landmarks">${landmarks}</g>`;

  cachedBordersHtml = INTERNAL_LAND_BORDERS.map((b) => `<path d="${ringToPath(b, false)}"/>`).join('');

  const waves = OCEAN_WAVES.map(([lon, lat]) => {
    const [x, y] = projectLonLat(lon, lat);
    return `<path class="wmap-wave" d="M${(x - 12).toFixed(1)} ${y.toFixed(1)} q4 -3 8 0 t8 0 t8 0 M${(x - 8).toFixed(1)} ${(y + 5.5).toFixed(1)} q4 -2.5 8 0 t8 0"/>`;
  }).join('');
  const labels = OCEAN_LABELS.map(({ text, pos }) => {
    const [x, y] = projectLonLat(pos[0], pos[1]);
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" class="wmap-ocean-label">${text}</text>`;
  }).join('');
  // Delicate antique caravel ships in the South Atlantic & Indian Ocean
  const drawShip = (lon: number, lat: number, flip = 1) => {
    const [sx, sy] = projectLonLat(lon, lat);
    return `<g class="wmap-ship" transform="translate(${sx.toFixed(1)},${sy.toFixed(1)}) scale(${flip},1)" aria-hidden="true">
      <path d="M-8 3 h16 l-2.5 4 h-11 z" fill="#6b4e38" opacity=".48"/>
      <path d="M0 3 v-10 M0 -6 q6 2.5 4.5 7.5 h-4.5 z M-1 -4.5 q-4.5 1.8 -3.5 5.8 h3.5 z" fill="#fff8e8" stroke="#47335e" stroke-width="0.9" opacity=".74"/>
      <path d="M-11 8.5 q4 -1.8 8 0 t8 0 t6 0" fill="none" stroke="#4b89b8" stroke-width="1" opacity=".42" stroke-linecap="round"/>
    </g>`;
  };
  cachedOceanDecoHtml = waves + labels + drawShip(-24, -14, 1) + drawShip(92, -16, -1);
}

export function renderWorldMapSvg(mapData: WorldMapData, activeRegion: string): string {
  ensureStaticGeometry();
  const p = `wm${++mapIdSeq}`;
  const landD = cachedLandUnionPath!;

  const atollsHtml = PACIFIC_ATOLLS.map(([lon, lat]) => {
    const [x, y] = projectLonLat(lon, lat);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.1"/>`;
  }).join('');

  const routesHtml = CIVILIZATION_ROUTES.map((route) => {
    const fromLit = (mapData.byRegion[route.from]?.count ?? 0) > 0;
    const toLit = (mapData.byRegion[route.to]?.count ?? 0) > 0;
    const activeTouch = route.from === activeRegion || route.to === activeRegion;
    const lit = fromLit && toLit;
    const cls = [
      'wmap-route',
      route.maritime ? 'is-sea' : 'is-land',
      lit ? 'is-lit' : '',
      activeTouch && lit ? 'is-focus' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `<path class="${cls}" d="${buildRoutePath(route.pts)}"/>`;
  }).join('');

  // Render region fills (clipped to real landmasses) so hover/click targets exact continents & islands.
  const regionZonesHtml = CIVILIZATION_REGIONS.map((meta) => {
    const stat = mapData.byRegion[meta.region];
    const count = stat?.count ?? 0;
    const heat = stat?.heat ?? 0;
    const selected = meta.region === activeRegion;
    const zonePath = ringToPath(meta.zone, true);
    const fill = heatGradId(p, heat);
    return `<g class="wmap-region${selected ? ' is-selected' : ''}${count > 0 ? ' is-lit' : ''}" data-map-region="${meta.region}" role="button" tabindex="0" aria-label="${safe(meta.region)}：已收录 ${count} 人">
      <path class="wmap-zone-fill" d="${zonePath}" fill="${fill}" clip-path="url(#${p}Land)"/>
      ${selected ? `<path class="wmap-zone-rim" d="${zonePath}" fill="url(#${p}SelGlow)" clip-path="url(#${p}Land)"/>` : ''}
    </g>`;
  }).join('');

  // Render sleek cartographic pins & beacons above coastlines so labels stay ultra-legible.
  const pinsHtml = CIVILIZATION_REGIONS.map((meta) => {
    const stat = mapData.byRegion[meta.region];
    const count = stat?.count ?? 0;
    const heat = stat?.heat ?? 0;
    const selected = meta.region === activeRegion;
    const [bx, by] = projectLonLat(meta.beacon[0], meta.beacon[1]);
    const [lx, ly] = projectLonLat(meta.label[0], meta.label[1]);
    const swatch = heatSwatchColor(heat);
    const displayRegion = tr(meta.region);
    let labelPx = 0;
    for (const ch of displayRegion) labelPx += ch.charCodeAt(0) > 127 ? 10.6 : 6.2;
    const pillW = Math.max(60, Math.ceil(labelPx + String(count).length * 6.8 + 28));
    const halfW = pillW / 2;
    const leaderLine = meta.leader
      ? `<line class="wmap-leader" x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${lx.toFixed(1)}" y2="${ly.toFixed(1)}"/>`
      : '';
    return `<g class="wmap-marker${selected ? ' is-selected' : ''}${count > 0 ? ' is-lit' : ''}" data-map-region="${meta.region}" role="button" tabindex="0" aria-label="${safe(meta.region)}：已收录 ${count} 人">
      ${leaderLine}
      <g class="wmap-beacon" transform="translate(${bx.toFixed(1)},${by.toFixed(1)})">
        ${selected ? '<circle class="wmap-beacon-pulse" r="11"/>' : ''}
        <circle class="wmap-beacon-dot" r="${selected ? 4.5 : count > 0 ? 3.5 : 2.7}"/>
      </g>
      <g class="wmap-pin" transform="translate(${lx.toFixed(1)},${ly.toFixed(1)})">
        <rect x="${(-halfW).toFixed(1)}" y="-11.5" width="${pillW.toFixed(1)}" height="23" rx="11.5" class="wmap-pin-bg"/>
        <circle cx="${(-halfW + 10.5).toFixed(1)}" cy="0" r="3.6" fill="${swatch}" stroke="#2b1e42" stroke-width="1.2"/>
        <text x="${(-halfW + 18).toFixed(1)}" y="3.6" text-anchor="start" class="wmap-pin-name">${meta.region}</text>
        <text x="${(halfW - 8).toFixed(1)}" y="3.6" text-anchor="end" class="wmap-pin-count">${count}</text>
      </g>
    </g>`;
  }).join('');

  const [, eqY] = projectLonLat(-164, 0);
  const arcticY = projectLonLat(100, 62)[1];

  return `<svg class="wmap-svg" viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="世界十大文明区域收录热力图">
    <defs>
      <radialGradient id="${p}Sea" cx="50%" cy="46%" r="62%">
        <stop offset="0%" stop-color="#e5f4fc"/>
        <stop offset="62%" stop-color="#c6e5f7"/>
        <stop offset="100%" stop-color="#a2d0ec"/>
      </radialGradient>
      <linearGradient id="${p}Arctic" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f7fbfe" stop-opacity="0.72"/>
        <stop offset="65%" stop-color="#f4f8fb" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#f4f8fb" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${p}H0" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f2ead9"/>
        <stop offset="100%" stop-color="#dfd2b8"/>
      </linearGradient>
      <linearGradient id="${p}H1" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#c7eedf"/>
        <stop offset="100%" stop-color="#8ed4bc"/>
      </linearGradient>
      <linearGradient id="${p}H2" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#87e2b2"/>
        <stop offset="100%" stop-color="#45b884"/>
      </linearGradient>
      <linearGradient id="${p}H3" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffe784"/>
        <stop offset="100%" stop-color="#f2b235"/>
      </linearGradient>
      <linearGradient id="${p}H4" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffc05c"/>
        <stop offset="100%" stop-color="#eb7330"/>
      </linearGradient>
      <linearGradient id="${p}SelGlow" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.4"/>
        <stop offset="50%" stop-color="#ffe680" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="#7c3aed" stop-opacity="0.24"/>
      </linearGradient>
      <filter id="${p}Drop" x="-4%" y="-6%" width="108%" height="114%">
        <feDropShadow dx="0" dy="2.5" stdDeviation="2.2" flood-color="#233b5c" flood-opacity="0.24"/>
      </filter>
      <clipPath id="${p}Land">
        <path d="${landD}"/>
      </clipPath>
    </defs>

    <!-- Antique-toybox ocean backdrop & ornate double cartouche frame -->
    <rect x="2" y="2" width="${MAP_W - 4}" height="${MAP_H - 4}" rx="18" fill="url(#${p}Sea)" stroke="#2f2144" stroke-width="2.4"/>
    <rect x="8.5" y="8.5" width="${MAP_W - 17}" height="${MAP_H - 17}" rx="13" fill="none" stroke="#ffffff99" stroke-width="1.4"/>
    <rect x="11" y="11" width="${MAP_W - 22}" height="${MAP_H - 22}" rx="11.5" fill="none" stroke="#31214424" stroke-width="1" stroke-dasharray="4 4"/>
    <!-- Decorative brass corner flourishes -->
    <g class="wmap-corners" aria-hidden="true">
      <path d="M18 32 V20 Q18 18 20 18 H32 M942 32 V20 Q942 18 940 18 H928 M18 438 V450 Q18 452 20 452 H32 M942 438 V450 Q942 452 940 452 H928"/>
    </g>

    <!-- Latitude / longitude graticule & Equator -->
    <g class="wmap-graticule" aria-hidden="true">
      ${cachedGraticuleHtml}
      <text x="24" y="${(eqY - 5).toFixed(1)}" class="wmap-eq-label">赤道 0°</text>
    </g>

    <!-- Engraved ocean ripples, ocean names & sailing caravels -->
    <g aria-hidden="true">${cachedOceanDecoHtml}</g>

    <!-- Coastal shallow-water turquoise shelf halo -->
    <g aria-hidden="true" opacity="0.68">
      <path d="${landD}" fill="none" stroke="#ffffff" stroke-width="10" stroke-linejoin="round" opacity="0.38"/>
      <path d="${landD}" fill="none" stroke="#6ec2ea" stroke-width="5.2" stroke-linejoin="round" opacity="0.6"/>
    </g>

    <!-- Subtle polar Greenland landmass -->
    <path class="wmap-polar" d="${cachedGreenlandPath}"/>

    <!-- Base landmass shadow silhouette -->
    <path d="${landD}" fill="#efe5d2" filter="url(#${p}Drop)"/>

    <!-- Clipped 10-region interactive civilization fills -->
    <g class="wmap-zones">${regionZonesHtml}</g>

    <!-- Gentle Arctic tundra frost veil over extreme high latitudes -->
    <rect x="0" y="0" width="${MAP_W}" height="${(arcticY + 34).toFixed(1)}" fill="url(#${p}Arctic)" clip-path="url(#${p}Land)" pointer-events="none"/>

    <!-- Stylized Polynesian atoll constellation inside Oceania -->
    <g class="wmap-atolls" data-map-region="大洋洲">${atollsHtml}</g>

    <!-- Subtle illustrated terrain relief (rivers, mountain ranges & cultural landmarks) clipped to land -->
    <g clip-path="url(#${p}Land)" aria-hidden="true">${cachedTerrainHtml}</g>

    <!-- Crisp coastline ink stroke + delicate internal civilization border dashes -->
    <g clip-path="url(#${p}Land)" class="wmap-internal-borders" aria-hidden="true">${cachedBordersHtml}</g>
    <path class="wmap-coast-stroke" d="${landD}" aria-hidden="true"/>

    <!-- Ancient Silk Road & Maritime Civilization Routes -->
    <g class="wmap-routes" aria-hidden="true">${routesHtml}</g>

    <!-- Ornate 8-point Nautical Compass Rose -->
    <g class="wmap-compass" transform="translate(86,388)" aria-hidden="true">
      <circle r="34" fill="#fffdf6e0" stroke="#312144" stroke-width="1.7"/>
      <circle r="28" fill="none" stroke="#c8942e" stroke-width="1" stroke-dasharray="2.4 2.4"/>
      <path d="M0-19 L4.6-4.6 L19 0 L4.6 4.6 L0 19 L-4.6 4.6 L-19 0 L-4.6-4.6 Z" fill="#ffd966" stroke="#312144" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M0-19 L4.6-4.6 L0 0 Z M19 0 L4.6 4.6 L0 0 Z M0 19 L-4.6 4.6 L0 0 Z M-19 0 L-4.6-4.6 L0 0 Z" fill="#312144" opacity="0.82"/>
      <path d="M-11-11 L-2.5-1.5 L0 0 L-1.5-2.5 Z M11-11 L1.5-2.5 L0 0 L2.5-1.5 Z M11 11 L2.5 1.5 L0 0 L1.5 2.5 Z M-11 11 L-1.5 2.5 L0 0 L-2.5 1.5 Z" fill="#c88d22" opacity="0.72"/>
      <circle r="2.8" fill="#fffdf6" stroke="#312144" stroke-width="1.3"/>
      <text y="-21.5" text-anchor="middle" class="wmap-compass-n">N</text>
      <text y="27.2" text-anchor="middle" class="wmap-compass-dir">S</text>
      <text x="24.2" y="2.8" text-anchor="middle" class="wmap-compass-dir">E</text>
      <text x="-24.2" y="2.8" text-anchor="middle" class="wmap-compass-dir">W</text>
    </g>

    <!-- Civilization Beacons & Sleek Callout Labels -->
    <g class="wmap-markers">${pinsHtml}</g>
  </svg>`;
}
