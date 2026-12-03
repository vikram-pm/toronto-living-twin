/** Sample mortgage book for the climate-risk view. Fictional loans on plausible Toronto locations:
 *  no real borrower, lender or property record is represented. Values in CAD. */
export type PropType = 'Condo' | 'Office' | 'Retail' | 'Rental' | 'Industrial' | 'Mixed use';
export interface Loan { id: string; name: string; hood: string; type: PropType; lat: number; lon: number; value: number; loan: number }

// [neighbourhood, label, type, lat, lon, value $M, LTV]
const RAW: [string, string, PropType, number, number, number, number][] = [
  // Don River, West Don Lands and the Port Lands
  ['Canary District', 'Canary condo tower', 'Condo', 43.6535, -79.3545, 142, 0.62],
  ['West Don Lands', 'River City rentals', 'Rental', 43.6561, -79.3553, 96, 0.68],
  ['West Don Lands', 'Front St E mid-rise', 'Mixed use', 43.6528, -79.3562, 58, 0.71],
  ['Distillery District', 'Distillery lofts', 'Mixed use', 43.6503, -79.3596, 74, 0.55],
  ['Port Lands', 'Commissioners St studios', 'Industrial', 43.6488, -79.3430, 61, 0.58],
  ['Port Lands', 'Villiers Island block A', 'Condo', 43.6457, -79.3528, 188, 0.66],
  ['Port Lands', 'Cherry St warehouse', 'Industrial', 43.6440, -79.3480, 27, 0.49],
  ['Corktown', 'Corktown Common townhomes', 'Rental', 43.6566, -79.3536, 44, 0.73],
  ['Lower Don', 'Bayview Ave works yard', 'Industrial', 43.6662, -79.3602, 19, 0.52],
  ['Lower Don', 'Eastern Ave studios', 'Office', 43.6598, -79.3563, 38, 0.64],
  ['Riverside', 'Broadview & Queen retail', 'Retail', 43.6596, -79.3497, 23, 0.61],
  ['Leslieville', 'Leslieville rentals', 'Rental', 43.6622, -79.3352, 31, 0.69],
  // Waterfront and Islands
  ['East Bayfront', 'Sugar Beach offices', 'Office', 43.6432, -79.3672, 214, 0.57],
  ['East Bayfront', 'Queens Quay E condo', 'Condo', 43.6441, -79.3701, 126, 0.67],
  ['Harbourfront', 'Harbourfront condo', 'Condo', 43.6393, -79.3812, 108, 0.63],
  ['Harbourfront', 'Queens Quay W tower', 'Condo', 43.6384, -79.3902, 97, 0.72],
  ['CityPlace', 'CityPlace tower', 'Condo', 43.6402, -79.3951, 133, 0.69],
  ['Fort York', 'Bathurst Quay rentals', 'Rental', 43.6372, -79.4012, 52, 0.66],
  ['Ontario Place', 'Lakeshore W pavilion', 'Retail', 43.6298, -79.4148, 35, 0.48],
  ['Toronto Islands', 'Ward\'s Island cottages', 'Rental', 43.6316, -79.3545, 9, 0.44],
  ['Toronto Islands', 'Centre Island venue', 'Retail', 43.6205, -79.3770, 14, 0.51],
  // Humber River and Humber Bay
  ['Humber Bay Shores', 'Humber Bay condo', 'Condo', 43.6241, -79.4772, 118, 0.71],
  ['Humber Bay Shores', 'Marine Parade tower', 'Condo', 43.6262, -79.4750, 104, 0.74],
  ['Humber Bay Shores', 'Park Lawn mixed use', 'Mixed use', 43.6290, -79.4868, 87, 0.65],
  ['Swansea', 'Riverside Dr homes', 'Rental', 43.6452, -79.4803, 12, 0.59],
  ['Humber Valley', 'Old Mill hotel', 'Mixed use', 43.6493, -79.4951, 46, 0.56],
  ['Humber Valley', 'Humber mouth marina', 'Retail', 43.6318, -79.4722, 17, 0.52],
  ['Bloor West Village', 'Bloor West retail', 'Retail', 43.6500, -79.4830, 22, 0.58],
  // Core and midtown, above the floodplains
  ['Financial District', 'King & Bay office tower', 'Office', 43.6487, -79.3812, 610, 0.48],
  ['Financial District', 'Union precinct office', 'Office', 43.6455, -79.3795, 455, 0.52],
  ['Yonge-Dundas', 'Yonge-Dundas retail', 'Retail', 43.6561, -79.3802, 188, 0.55],
  ['Yorkville', 'Yorkville condo', 'Condo', 43.6710, -79.3930, 236, 0.58],
  ['Bay-Bloor', 'Bay & Bloor office', 'Office', 43.6702, -79.3870, 312, 0.5],
  ['The Annex', 'Annex rentals', 'Rental', 43.6680, -79.4060, 41, 0.62],
  ['St. Lawrence', 'St. Lawrence condo', 'Condo', 43.6487, -79.3715, 92, 0.6],
  ['King West', 'King West lofts', 'Mixed use', 43.6440, -79.4000, 118, 0.64],
  ['Liberty Village', 'Liberty Village offices', 'Office', 43.6392, -79.4202, 141, 0.59],
  ['Regent Park', 'Regent Park rentals', 'Rental', 43.6600, -79.3612, 66, 0.7],
  ['Cabbagetown', 'Cabbagetown rowhouses', 'Rental', 43.6650, -79.3652, 18, 0.57],
  ['Church-Wellesley', 'Church St condo', 'Condo', 43.6651, -79.3810, 77, 0.66],
  ['Kensington', 'Kensington mixed use', 'Mixed use', 43.6540, -79.4002, 24, 0.61],
  ['Trinity Bellwoods', 'Queen W retail', 'Retail', 43.6470, -79.4132, 29, 0.6],
  ['Parkdale', 'Parkdale rentals', 'Rental', 43.6401, -79.4351, 33, 0.68],
  ['Roncesvalles', 'Roncesvalles retail', 'Retail', 43.6481, -79.4482, 16, 0.55],
  ['High Park', 'High Park rentals', 'Rental', 43.6462, -79.4641, 27, 0.6],
  ['Riverdale', 'Danforth retail', 'Retail', 43.6782, -79.3502, 21, 0.62],
  ['Davisville', 'Davisville condo', 'Condo', 43.6990, -79.3970, 84, 0.63],
];
export const LOANS: Loan[] = RAW.map(([hood, name, type, lat, lon, v, ltv], i) => ({ id: 'L' + String(i + 1).padStart(3, '0'), name, hood, type, lat, lon, value: v * 1e6, loan: Math.round(v * ltv * 10) / 10 * 1e6 }));

/** River floodplain corridors, drawn from each river's course with a half-width in metres.
 *  Illustrative only: not TRCA regulatory mapping, and it ignores flood protection such as the Don Mouth naturalization. */
export const RIVERS: { name: 'Don' | 'Humber'; half: number; line: [number, number][]; blobs: [number, number, number][] }[] = [
  { name: 'Don', half: 170, line: [[43.6860, -79.3622], [43.6780, -79.3632], [43.6700, -79.3610], [43.6640, -79.3592], [43.6590, -79.3566], [43.6540, -79.3556], [43.6500, -79.3560], [43.6470, -79.3562], [43.6468, -79.3470]],
    blobs: [[43.6548, -79.3552, 330], [43.6466, -79.3500, 620]] },
  { name: 'Humber', half: 200, line: [[43.6690, -79.5010], [43.6600, -79.4990], [43.6495, -79.4950], [43.6430, -79.4862], [43.6370, -79.4792], [43.6310, -79.4732], [43.6262, -79.4722]],
    blobs: [[43.6255, -79.4760, 380]] },
];

export type ScenarioId = 'today' | 'record' | 'storm';
export interface Scenario { id: ScenarioId; name: string; short: string; blurb: string; lake: number | null; rivers: boolean; wave: number }
/** lake: water level above Lake Ontario's long-term mean (74.75 m IGLD 1985); null means the live gauge. wave: run-up and wind set-up on top. */
export const SCENARIOS: Scenario[] = [
  { id: 'today', name: 'Today', short: 'Live lake level', blurb: 'Live Lake Ontario level from the Toronto harbour gauge. Rivers at normal flow.', lake: null, rivers: false, wave: 0.3 },
  { id: 'record', name: '2019 record lake', short: '+1.29 m lake', blurb: 'Lake Ontario at its May 2019 record (75.92 m IGLD 85), with wind set-up along the shore.', lake: 1.29, rivers: false, wave: 0.6 },
  { id: 'storm', name: '100-year storm', short: 'Rivers + high lake', blurb: 'A 100-year storm: the Don and Humber leave their banks while the lake is high.', lake: 1.45, rivers: true, wave: 0.8 },
];
